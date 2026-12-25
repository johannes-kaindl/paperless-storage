// vendored from obsidian-kit@0.169.0, src/apps/paperless-storage/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zustand und Ablaeufe von Paperless Storage; `mountPaperlessStorage` legt den Controller an, die Plugin-Klasse im Repo ruft nur das.

import { Notice, TFile, type App, type Plugin, MarkdownView, type Menu } from "obsidian";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { mergeSettings } from "../../../kit/settings";
import { getLang, t } from "../../../kit/i18n";
import { loadSecretValue, persistSecretValue } from "../../../kit/secret-value";
import { createDeviceStore, type DeviceValue } from "../../../kit-obsidian/device-store";
import { installFolderHide, type FolderHideHandle } from "../../../kit-obsidian/folder-hide";
import { confirmAction } from "../../../kit-obsidian/confirm";
import type { ConnectionTestResult } from "../../../kit-obsidian/connection-test-setting";
import { obsidianSecretStore } from "../../../kit-obsidian/secrets";
import { settingsFile, settingsUnread } from "../../../kit-obsidian/external-settings";
import { adoptLinkedSecret, ensureVaultSalt, secretIdWithin, vaultSaltMemory } from "../../../kit-obsidian/secret-link";
import {
  DEFAULT_SETTINGS,
  isConfigured,
  resolveCacheFolder,
  API_TOKEN_SECRET_ID,
  PLUGIN_ID,
  type PaperlessSettings,
  paperlessConfig,
} from "../core/settings";
import { searchRequest } from "../../../kit/paperless-api";
import { PaperlessHttpError, describePaperlessError } from "../../../kit/paperless-api";
import { obsidianTransport } from "./http";
import { PaperlessCache } from "./cache";
import { OWN_CACHE_NAME } from "../core/cache-policy";
import { registerPaperlessEmbed } from "./embed";
import { PaperlessFileView, VIEW_TYPE_PAPERLESS } from "./file-view";
import { PaperlessSettingTab } from "./settings-tab";
import { runTitleSync } from "./title-sync-runner";
import { InsertDocumentModal } from "./insert-modal";
import { placeInCard, placeInView, type InsertPlace } from "./insert-place";
import { registerPaperlessStorageCli } from "./cli";
import { PickDocumentModal } from "./search-modal";
import { offloadDocument } from "./offload-runner";
import { addSnapshotBrowserCommand } from "../../../kit-obsidian/snapshot-browser";
import { fetchTextNote, type TextNoteDeps } from "./text-note-runner";
import { parseStub, StubParseError } from "../core/stub";
import { vaultDirname } from "../../../pure/vault-path";
import type { CliRegistration } from "../../../kit-obsidian/cli-actions";
import { PaperlessInsecureError } from "../../../kit/paperless-api";

export class PaperlessStorageController {
  settings: PaperlessSettings = DEFAULT_SETTINGS;
  /** Ergebnis der Anmeldung am Obsidian-CLI (`available: false` unter 1.12.2 und auf Mobilgeraeten). */
  cli: CliRegistration | null = null;
  private settingTab: PaperlessSettingTab | null = null;
  private folderHide: FolderHideHandle | null = null;
  /** Der Wert, der zuletzt sicher im Schlüsselbund lag; nur ein anderer wird geschrieben. */
  private storedToken: string | null = null;
  /** Die Kennung, unter der dieses Gerät den Token zuletzt hatte: kommt per Sync ein anderes Vault-Salz, ist sie die einzige Spur. */
  private readonly lastTokenId: DeviceValue<string | null>;
  private readonly app: App;

  constructor(private readonly plugin: Plugin) {
    this.app = plugin.app;
    this.lastTokenId = createDeviceStore(plugin.app, PLUGIN_ID).value<string | null>("token-id", { fallback: null, parse: (raw) => (typeof raw === "string" && raw !== "" ? raw : undefined) });
  }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start, ohne zu speichern. */
  reloadSettings(data: Record<string, unknown>): void {
    // Ein Stand ohne Salz (ältere Fassung auf dem anderen Gerät) nimmt die eigene Kennung nicht weg.
    const own = this.settings;
    const known = typeof data.vaultSalt === "string" && data.vaultSalt !== "";
    const { settings } = this.readSettings(known ? data : { ...data, vaultSalt: own.vaultSalt, secretId: own.secretId, previousSecretId: own.previousSecretId });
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
    const store = obsidianSecretStore(this.app);
    // data.json war beim Start nicht lesbar: ihr Salz ist unbekannt, ein Umzug legte den Token unter eine Kennung, die niemand wiederfindet. Dann nur lesen.
    const target = settingsUnread(this.plugin) ? null : store;
    const salt = ensureVaultSalt(settings.vaultSalt, vaultSaltMemory(this.app, PLUGIN_ID, settingsFile(this.plugin)));
    settings.vaultSalt = salt.salt;
    // Der Eintrag unter der früheren festen Kennung zieht unter die des Vaults; er bleibt stehen (`adoptLinkedSecret`).
    const fixed = secretIdWithin(PLUGIN_ID, "api-token", salt.salt);
    // Ohne data.json ist es ein neuer Anfang: weder die gemerkte Kennung noch ein alter Eintrag gehören sicher zu diesem Vault.
    const fresh = settingsFile(this.plugin) === "missing";
    if (fresh) this.lastTokenId.clear();
    const remembered = this.lastTokenId.get();
    // Übernimmt die gemerkte Kennung dieses Geräts; die neue Verknüpfung muss gespeichert werden, sonst gewinnt beim nächsten Start ein alter Eintrag.
    let fromRemembered = false;
    if (remembered !== null && remembered !== fixed && !this.hasSecret(fixed) && this.hasSecret(remembered) && adoptLinkedSecret(target, { linked: remembered, fixed }).state === "adopted") {
      settings.secretId = fixed;
      fromRemembered = true;
    }
    // Käme das Salz vom Gerät zurück (vorerst aus, `restore` in `vaultSaltMemory`), wäre hier längst umgestellt: der Eintrag unter der früheren festen Kennung ist überholt.
    const linked = settings.secretId !== "" ? settings.secretId : salt.restored || fresh ? fixed : this.hasSecret(API_TOKEN_SECRET_ID) ? API_TOKEN_SECRET_ID : "";
    const adopted = adoptLinkedSecret(target, { linked, fixed, previous: settings.previousSecretId, restored: salt.restored });
    settings.secretId = adopted.id;
    settings.previousSecretId = adopted.previous;
    const tokenLoad = loadSecretValue(settings.apiToken, store, adopted.id || fixed);
    // Zwei Werte, von denen nur einer weitergeführt wird (auch ein abweichender aus data.json), werden gemeldet.
    if (adopted.state === "conflict" || tokenLoad.conflict) new Notice(t("notice.tokenConflict"), 10000);
    settings.apiToken = tokenLoad.value;
    // Leer gelesen (auch: unlesbar) gilt als Stand: sonst löschte das nächste Speichern den Eintrag.
    this.storedToken = tokenLoad.state === "keychain" || tokenLoad.state === "cleaned" || tokenLoad.state === "migrated" || tokenLoad.state === "empty" ? tokenLoad.value : null;
    const usedId = tokenLoad.state === "migrated" ? fixed : adopted.id || fixed;
    if (tokenLoad.value !== "" && this.storedToken !== null && usedId !== API_TOKEN_SECRET_ID) this.lastTokenId.set(usedId);
    if (tokenLoad.state === "migrated") settings.secretId = fixed;
    if (tokenLoad.error !== undefined) console.warn(`[paperless-storage] API token stays in data.json — ${tokenLoad.error}`);
    return { settings, dirty: tokenLoad.dirty || salt.changed || adopted.changed || fromRemembered };
  }

  private hasSecret(id: string): boolean {
    try {
      return (obsidianSecretStore(this.app).get(id) ?? "") !== "";
    } catch {
      // Unlesbar: als vorhanden führen, `adoptLinkedSecret` lässt die Verknüpfung dann stehen.
      return true;
    }
  }

  /** Die Kennung, unter die die Geheimnis-Zeile schreibt. */
  tokenSecretId(): string {
    const salt = ensureVaultSalt(this.settings.vaultSalt, vaultSaltMemory(this.app, PLUGIN_ID, settingsFile(this.plugin)));
    this.settings.vaultSalt = salt.salt;
    return secretIdWithin(PLUGIN_ID, "api-token", salt.salt);
  }

  /** Der Nutzer hat den Token in der Zeile gesetzt oder geleert: ab jetzt gilt nur die Kennung des Vaults, die alte wird nicht mehr übernommen. */
  async setToken(value: string): Promise<void> {
    this.settings.apiToken = value;
    this.settings.secretId = this.tokenSecretId();
    this.settings.previousSecretId = "";
    this.storedToken = null;
    await this.saveSettings();
  }

  async load(): Promise<void> {
    const loaded = this.readSettings(await this.plugin.loadData());
    this.settings = loaded.settings;
    if (loaded.dirty) await this.saveSettings();

    const cache = new PaperlessCache(this.app, { folder: () => resolveCacheFolder(this.settings), extensions: ["pdf"], ownName: (name) => OWN_CACHE_NAME.test(name) }, (from, to) => { new Notice(t("notice.cacheKept", from, to), 10000); });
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
          target.place,
        ).open();
        return true;
      },
    });

    this.plugin.addCommand({
      id: "fetch-text-note",
      name: t("command.textNote"),
      // Auf einer offenen `.paperless`-Datei deren Dokument, sonst die Suche.
      callback: () => { this.textNoteCommand(deps); },
    });
    const offload = (file: TFile): void => {
      if (!isConfigured(this.settings)) { new Notice(t("notConfigured")); return; }
      void offloadDocument(deps, file);
    };
    this.plugin.addCommand({
      id: "offload-document",
      name: t("command.offload"),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (file?.extension.toLowerCase() !== "pdf") return false;
        if (!checking) offload(file);
        return true;
      },
    });
    this.plugin.registerEvent(this.app.workspace.on("file-menu", (menu: Menu, file: unknown) => {
      if (!(file instanceof TFile) || file.extension.toLowerCase() !== "pdf") return;
      menu.addItem((item) => item.setTitle(t("command.offload")).setIcon("upload").onClick(() => { offload(file); }));
    }));
    this.plugin.registerEvent(this.app.workspace.on("file-menu", (menu: Menu, file: unknown) => {
      if (!(file instanceof TFile) || file.extension !== "paperless") return;
      menu.addItem((item) => item.setTitle(t("command.textNote")).setIcon("file-text").onClick(() => { void this.textNoteFor(deps, file); }));
    }));

    // Holt die Stände zurück, die der Kit-Schreiber vor dem Überschreiben einer Transkript-Notiz sichert; der Befehl lässt sie beim Umbenennen auch mitziehen.
    addSnapshotBrowserCommand(this.plugin, { pluginId: PLUGIN_ID, strings: { lang: getLang() === "de" ? "de" : "en" } });

    // Am Obsidian-CLI: dieselben Funktionen wie Befehle und Suchdialog, mit denselben Abhaengigkeiten.
    this.cli = registerPaperlessStorageCli(this.plugin, deps);
  }

  private textNoteCommand(deps: TextNoteDeps): void {
    if (!isConfigured(this.settings)) {
      new Notice(t("notConfigured"));
      return;
    }
    const active = this.app.workspace.getActiveFile();
    if (active?.extension === "paperless") {
      void this.textNoteFor(deps, active);
      return;
    }
    const folder = vaultDirname(active?.path ?? "");
    new PickDocumentModal(deps, (item) => { void fetchTextNote(deps, { id: item.id, folder }); }).open();
  }

  /** "Text als Notiz holen" für das Dokument einer `.paperless`-Datei. */
  private async textNoteFor(deps: TextNoteDeps, stub: TFile): Promise<void> {
    if (!isConfigured(this.settings)) {
      new Notice(t("notConfigured"));
      return;
    }
    let id: number;
    try {
      id = parseStub(await this.app.vault.read(stub)).id;
    } catch (e) {
      new Notice(t("brokenStub", e instanceof StubParseError ? e.message : String(e)));
      return;
    }
    await fetchTextNote(deps, { id, stub, folder: vaultDirname(stub.path) });
  }

  /** Editor für "Dokument einfügen": der aktive (nicht im Lesemodus), bei Fokus in der eigenen Ansicht der zuletzt benutzten Notiz im Bearbeiten-Modus. */
  private insertTarget(): { place: InsertPlace; path: string } | null {
    const { workspace } = this.app;
    const active = workspace.activeEditor;
    if (active?.editor) {
      if (active instanceof MarkdownView) {
        // Wie Obsidians `editorCallback`: nicht im Lesemodus, nicht bei Fokus im Titel oder in den Eigenschaften.
        if (active.getMode() !== "source" || activeDocument.activeElement?.closest(".inline-title, .view-header-title, .metadata-container")) return null;
      }
      const { editor, file } = active;
      const place = active instanceof MarkdownView && file !== null ? placeInView(this.app, active, file) : placeInCard(this.app, active, editor);
      return { place, path: file?.path ?? "" };
    }
    if (workspace.getActiveViewOfType(PaperlessFileView) === null) return null;
    const main = mainMarkdownView(this.app);
    return main?.editor ? { place: placeInView(this.app, main.view, main.file), path: main.file.path } : null;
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
    // Ein unveränderter Token wird nicht geschrieben: sonst löschte ein Speichern mit leer gelesenem Feld den Eintrag.
    let persisted = "";
    if (this.settings.apiToken !== this.storedToken) {
      const fixed = this.tokenSecretId();
      const stored = persistSecretValue(this.settings.apiToken, obsidianSecretStore(this.app), fixed);
      this.settings.apiToken = stored.value;
      persisted = stored.persisted;
      if (stored.error !== undefined) console.warn(`[paperless-storage] API token ${stored.state === "kept" ? "stays in data.json" : "could not be updated"} — ${stored.error}`);
      else {
        this.storedToken = stored.value;
        this.settings.secretId = fixed;
        if (stored.value === "") this.lastTokenId.clear();
        else this.lastTokenId.set(fixed);
      }
    }
    await this.plugin.saveData({ ...this.settings, apiToken: persisted });
  }
}
