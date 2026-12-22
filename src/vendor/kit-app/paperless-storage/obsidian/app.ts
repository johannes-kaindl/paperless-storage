// vendored from obsidian-kit@0.160.1, src/apps/paperless-storage/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zustand und Ablaeufe von Paperless Storage; `mountPaperlessStorage` legt den Controller an, die Plugin-Klasse im Repo ruft nur das.

import { Notice, type App, type Plugin, MarkdownView, type Editor } from "obsidian";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { mergeSettings } from "../../../kit/settings";
import { t } from "../../../kit/i18n";
import { loadSecretValue, persistSecretValue } from "../../../kit/secret-value";
import { installFolderHide, type FolderHideHandle } from "../../../kit-obsidian/folder-hide";
import { confirmAction } from "../../../kit-obsidian/confirm";
import type { ConnectionTestResult } from "../../../kit-obsidian/connection-test-setting";
import { obsidianSecretStore } from "../../../kit-obsidian/secrets";
import {
  DEFAULT_SETTINGS,
  isConfigured,
  resolveCacheFolder,
  API_TOKEN_SECRET_ID,
  type PaperlessSettings,
  paperlessConfig,
} from "../core/settings";
import { searchRequest } from "../../../kit/paperless-api";
import { PaperlessHttpError, describePaperlessError } from "../../../kit/paperless-api";
import { obsidianTransport } from "./http";
import { ManagedCacheFolder } from "../../../kit-obsidian/managed-cache-folder";
import { OWN_CACHE_NAME } from "../core/cache-policy";
import { registerPaperlessEmbed } from "./embed";
import { PaperlessFileView, VIEW_TYPE_PAPERLESS } from "./file-view";
import { PaperlessSettingTab } from "./settings-tab";
import { runTitleSync } from "./title-sync-runner";
import { InsertDocumentModal } from "./insert-modal";
import { registerPaperlessStorageCli } from "./cli";
import type { CliRegistration } from "../../../kit-obsidian/cli-actions";
import { PaperlessInsecureError } from "../../../kit/paperless-api";

export class PaperlessStorageController {
  settings: PaperlessSettings = DEFAULT_SETTINGS;
  /** Ergebnis der Anmeldung am Obsidian-CLI (`available: false` unter 1.12.2 und auf Mobilgeraeten). */
  cli: CliRegistration | null = null;
  private settingTab: PaperlessSettingTab | null = null;
  private folderHide: FolderHideHandle | null = null;
  private readonly app: App;

  constructor(private readonly plugin: Plugin) {
    this.app = plugin.app;
  }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start, ohne zu speichern. */
  reloadSettings(data: Record<string, unknown>): void {
    const { settings } = this.readSettings(data);
    this.settings = settings;
    this.folderHide?.update(resolveCacheFolder(this.settings), this.settings.hideCacheFolder);
    this.settingTab?.update();
  }

  /** Baut den Stand, ohne ihn zu übernehmen (wirft bei unbrauchbarem Inhalt). `dirty`: die Datei trägt den Token noch und muss geleert werden. */
  private readSettings(stored: unknown): { settings: PaperlessSettings; dirty: boolean } {
    const settings = mergeSettings(DEFAULT_SETTINGS, stored);
    if ([settings.serverUrl, settings.apiToken, settings.cacheFolder].some((v) => typeof v !== "string")) throw new TypeError("serverUrl, apiToken and cacheFolder must be text");
    // Der API-Token gehoert in Obsidians Schluesselbund, nicht in data.json (Klartext, wandert mit jedem
    // Vault-Sync). Ein Altwert wird beim ersten Laden hinuebergehoben und in der Datei geleert; im Speicher
    // steht er weiter unter `settings.apiToken`, die Netzwege aendern sich nicht. Nimmt der Schluesselbund
    // den Wert nicht an, bleibt er in data.json (kein stiller Verlust).
    const tokenLoad = loadSecretValue(settings.apiToken, obsidianSecretStore(this.app), API_TOKEN_SECRET_ID);
    settings.apiToken = tokenLoad.value;
    if (tokenLoad.error !== undefined) console.warn(`[paperless-storage] API token stays in data.json — ${tokenLoad.error}`);
    return { settings, dirty: tokenLoad.dirty };
  }

  async load(): Promise<void> {
    const loaded = this.readSettings(await this.plugin.loadData());
    this.settings = loaded.settings;
    if (loaded.dirty) await this.saveSettings();

    const cache = new ManagedCacheFolder(this.app, { folder: () => resolveCacheFolder(this.settings), extensions: ["pdf"], ownName: (name) => OWN_CACHE_NAME.test(name) });
    const deps = {
      app: this.app,
      transport: obsidianTransport(),
      cache,
      settings: () => this.settings,
    };

    // Nicht-werfende Registrierungen zuerst (PROF-OBS-13).
    this.settingTab = new PaperlessSettingTab(this.plugin, this);
    this.plugin.addSettingTab(this.settingTab);
    // Nach onLayoutReady: der Griff braucht rootSplit.doc, das Dokument des Datei-Explorers.
    this.app.workspace.onLayoutReady(() => this.applyCacheFolderVisibility());
    this.plugin.register(() => {
      this.folderHide?.remove();
      this.folderHide = null;
    });

    const unregister = registerPaperlessEmbed(deps);
    if (unregister) {
      this.plugin.register(unregister);
    } else {
      new Notice(t("notice.embedsUnavailable"));
    }

    this.plugin.registerView(VIEW_TYPE_PAPERLESS, (leaf) => new PaperlessFileView(leaf, deps));
    try {
      this.plugin.registerExtensions(["paperless"], VIEW_TYPE_PAPERLESS);
    } catch (e) {
      console.warn("[paperless-storage] could not claim '.paperless' as a file view:", e);
    }

    this.plugin.addCommand({
      id: "clear-cache",
      name: t("command.clearCache"),
      callback: async () => {
        // Rueckfrage: das Leeren verwirft alle zwischengespeicherten Dokumente (und damit die
        // Offline-Lesbarkeit, bis sie neu geladen sind).
        const go = await confirmAction(this.app, {
          title: t("confirm.clear.title"),
          message: t("confirm.clear.body"),
          confirmLabel: t("confirm.clear.ok"),
          cancelLabel: t("confirm.cancel"),
        });
        if (!go) return;
        const result = await cache.clear();
        if (result.ok) new Notice(t("notice.cacheCleared", result.removed));
        else if (result.existing.length === 0) new Notice(t("notice.cacheFolderMissing", result.folder));
        else new Notice(t("notice.cacheFolderOtherSpelling", result.folder, result.existing.join(", ")), 10000);
      },
    });

    this.plugin.addCommand({
      id: "sync-titles",
      name: t("command.syncTitles"),
      callback: () => {
        // Eine Ablehnung (renameFile/vault.modify wirft in der Schleife) landete sonst als
        // unhandled rejection ohne jede Rueckmeldung fuer den Nutzer (Befund 2, Gesamt-
        // Review Phase 2).
        runTitleSync(deps).catch((e: unknown) => {
          new Notice(t("notice.titleSyncFailed", String(e)));
        });
      },
    });

    this.plugin.addCommand({
      id: "insert-document",
      name: t("command.insert"),
      // checkCallback statt editorCallback: liegt die eigene Ansicht fokussiert in einer Seitenleiste, gibt es keinen aktiven Editor und der Befehl fehlte in der Palette.
      checkCallback: (checking) => {
        const target = this.insertTarget();
        if (!target) return false;
        if (checking) return true;
        if (!isConfigured(this.settings)) {
          new Notice(t("notConfigured"));
          return true;
        }
        new InsertDocumentModal(
          {
            app: this.app,
            transport: deps.transport,
            settings: () => this.settings,
            sourcePath: target.path,
          },
          target.editor,
        ).open();
        return true;
      },
    });

    // Am Obsidian-CLI: dieselben Funktionen wie Befehle und Suchdialog, mit denselben Abhaengigkeiten.
    this.cli = registerPaperlessStorageCli(this.plugin, deps);
  }

  /** Editor für "Dokument einfügen": der aktive (nicht im Lesemodus), bei Fokus in der eigenen Ansicht der zuletzt benutzten Notiz im Bearbeiten-Modus. */
  private insertTarget(): { editor: Editor; path: string } | null {
    const { workspace } = this.app;
    const active = workspace.activeEditor;
    if (active?.editor) {
      if (active instanceof MarkdownView) {
        // Wie Obsidians `editorCallback`: nicht im Lesemodus, nicht bei Fokus im Titel oder in den Eigenschaften.
        if (active.getMode() !== "source" || activeDocument.activeElement?.closest(".inline-title, .view-header-title, .metadata-container")) return null;
      }
      return { editor: active.editor, path: active.file?.path ?? "" };
    }
    if (workspace.getActiveViewOfType(PaperlessFileView) === null) return null;
    const main = mainMarkdownView(this.app);
    return main?.editor ? { editor: main.editor, path: main.file.path } : null;
  }

  /** "Verbindung testen" im Einstellungs-Tab: eine Suchanfrage prueft URL, Token und Erreichbarkeit
   *  in einem Zug. Ein abgelehnter Token bekommt seine eigene Meldung, nicht den HTTP-Rohtext. Das Ergebnis
   *  steht unter der Zeile (Kit-Verbindungstest), keine Notice. */
  async testConnection(): Promise<ConnectionTestResult> {
    if (!isConfigured(this.settings)) return { ok: false, message: t("notConfigured") };
    try {
      await obsidianTransport().text(searchRequest(paperlessConfig(this.settings), ""));
      return { ok: true, message: t("notice.connected") };
    } catch (e) {
      if (e instanceof PaperlessInsecureError) return { ok: false, message: t("insecureHttp") };
      if (e instanceof PaperlessHttpError) {
        return { ok: false, message: e.status === 401 || e.status === 403 ? t("invalidToken") : `Paperless storage: ${describePaperlessError(e)}` };
      }
      return { ok: false, message: t("notice.unreachable") };
    }
  }

  /** Blendet den Cache-Ordner samt Inhalt im Datei-Explorer aus bzw. ein (Kit `folder-hide`).
   *  Erster Aufruf installiert das Stylesheet, jeder weitere aktualisiert es. Ziel ist das
   *  Dokument des Haupt-Workspace (`rootSplit.doc`), nicht `activeDocument` — das waere im
   *  ausgelagerten Einstellungsfenster (Obsidian >=1.13) oder einem Pop-out das falsche. */
  applyCacheFolderVisibility(): void {
    const folder = resolveCacheFolder(this.settings);
    const hide = this.settings.hideCacheFolder;
    if (this.folderHide) {
      this.folderHide.update(folder, hide);
      return;
    }
    // Kosmetisch: ein Fehler beim Anhaengen darf das Laden nie abbrechen (Kit meldet ihn hier).
    this.folderHide = installFolderHide(this.app.workspace.rootSplit.doc, folder, hide, (e) => {
      console.warn("paperless-storage: Cache-Ordner konnte nicht ausgeblendet werden", e);
    });
  }

  async saveSettings(): Promise<void> {
    // Token in den Schluesselbund, data.json ohne ihn; im Speicher bleibt er (nur Zeilenumbrueche
    // entfernt, wie der Schluesselbund es tut). Verweigert der Schluesselbund den Wert, bleibt er in
    // data.json (Klartext mit Warnung, kein stiller Verlust).
    const stored = persistSecretValue(this.settings.apiToken, obsidianSecretStore(this.app), API_TOKEN_SECRET_ID);
    this.settings.apiToken = stored.value;
    if (stored.error !== undefined) console.warn(`[paperless-storage] API token ${stored.state === "kept" ? "stays in data.json" : "could not be updated"} — ${stored.error}`);
    await this.plugin.saveData({ ...this.settings, apiToken: stored.persisted });
  }
}
