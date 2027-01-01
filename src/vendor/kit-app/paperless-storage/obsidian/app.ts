// vendored from obsidian-kit@0.178.0, src/apps/paperless-storage/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zustand und Ablaeufe von Paperless Storage; `mountPaperlessStorage` legt den Controller an, die Plugin-Klasse im Repo ruft nur das.

import { Notice, TFile, type App, type Plugin, MarkdownView, type Menu } from "obsidian";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { isFiniteNumber } from "../../../kit/read-value";
import { mergeSettings } from "../../../kit/settings";
import { check, oneOf, validateSettings } from "../../../kit/settings_schema";
import { getLang, t } from "../../../kit/i18n";
import { loadSecretValue, persistSecretValue } from "../../../kit/secret-value";
import { createDeviceSecrets, secretTarget, type DeviceSecrets, type DeviceSecretStore, type SecretUse } from "../../../kit-obsidian/device-secrets";
import { createDeviceStore } from "../../../kit-obsidian/device-store";
import { redactUrlCredentials } from "../../../kit/redact";
import { installFolderHide, type FolderHideHandle } from "../../../kit-obsidian/folder-hide";
import { confirmAction } from "../../../kit-obsidian/confirm";
import type { ConnectionTestResult } from "../../../kit-obsidian/connection-test-setting";
import { obsidianSecretStore } from "../../../kit-obsidian/secrets";
import { claimExtensions } from "../../../kit-obsidian/claim-extensions";
import { settingsFile } from "../../../kit-obsidian/external-settings";
import { ensureVaultSalt, secretIdWithin } from "../../../kit-obsidian/secret-link";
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
  /** `data.json` trägt den Token im Klartext, weil der Schlüsselbund ihn nicht angenommen hat (die Einstellungsseite sagt es). */
  tokenInFile = false;
  /** Welcher Schlüsselbund-Eintrag auf diesem Gerät für den Token gilt; gelesen und geschrieben wird nur über `store`. */
  private readonly secrets: DeviceSecrets;
  readonly secretStore: DeviceSecretStore;
  private readonly app: App;

  constructor(private readonly plugin: Plugin) {
    this.app = plugin.app;
    this.secrets = createDeviceSecrets(plugin.app, PLUGIN_ID, obsidianSecretStore(plugin.app));
    this.secretStore = this.secrets.store;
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
    const merged = mergeSettings(DEFAULT_SETTINGS, stored);
    if ([merged.serverUrl, merged.apiToken, merged.cacheFolder].some((v) => typeof v !== "string")) throw new TypeError("serverUrl, apiToken and cacheFolder must be text");
    // `mergeSettings` behält unbekannte Schlüssel (eine neuere Version auf einem anderen Gerät), `validateSettings` prüft die bekannten.
    const settings: PaperlessSettings = {
      ...merged,
      ...validateSettings(DEFAULT_SETTINGS, stored, {
        fileVersion: oneOf(["archive", "original"]),
        embedHeight: check((v) => v === null || (isFiniteNumber(v) && v > 0)),
      }),
    };
    // Der API-Token gehoert in Obsidians Schluesselbund, nicht in data.json (Klartext, wandert mit jedem
    // Vault-Sync). Ein Altwert wird beim ersten Laden hinuebergehoben und in der Datei geleert; im Speicher
    // steht er weiter unter `settings.apiToken`, die Netzwege aendern sich nicht. Nimmt der Schluesselbund
    // den Wert nicht an, bleibt er in data.json (kein stiller Verlust).
    const file = settingsFile(this.plugin);
    // Ein Stand ohne Salz (ältere Fassung auf dem anderen Gerät) behält das laufende.
    const salt = this.secrets.vaultSalt(settings.vaultSalt, file, this.settings.vaultSalt);
    settings.vaultSalt = salt.salt;
    const use = this.tokenUse(settings);
    // Der Eintrag unter der früheren festen Kennung zieht unter die des Vaults. Ohne data.json ist es ein neuer Anfang: er gehört nicht sicher zu diesem Vault.
    // Bis 0.12.3 merkte sich das Gerät, unter welcher Kennung der Token zuletzt lag. Nennt die Datei keine (ältere Fassung auf dem anderen Gerät), ist das beim Update die einzige Spur.
    const lastId = createDeviceStore(this.plugin.app, PLUGIN_ID).value<string | null>("token-id", { fallback: null, parse: (raw) => (typeof raw === "string" && raw !== "" ? raw : undefined) });
    const remembered = file === "missing" ? null : lastId.get();
    const linked = settings.secretId || (file === "missing" ? use.fixed : remembered !== null && this.hasSecret(remembered) ? remembered : API_TOKEN_SECRET_ID);
    const found = this.secrets.resolve({ ...use, linked, previous: settings.previousSecretId });
    // Sobald das Verzeichnis des Geräts den Token führt, ist die Spur verbraucht.
    if (this.hasSecret(found.id)) lastId.clear();
    settings.secretId = found.id;
    settings.previousSecretId = found.previous;
    // Lag der Wert bisher im Klartext in data.json, steht er nirgends sonst: Eine gesyncte Datei ohne ihn (anderes Gerät) darf ihn hier nicht still nehmen. Für einen anderen Server gilt er nicht.
    const onlyCopy = this.tokenInFile && !settings.apiTokenCleared && secretTarget(this.settings.serverUrl) === use.target ? this.settings.apiToken : "";
    // Ein Klartext-Altwert geht unter die feste Kennung, wenn unter der verknüpften nichts liegt.
    const tokenLoad = loadSecretValue(settings.apiToken || onlyCopy, this.secrets.fromFile(use), this.hasSecret(found.id) ? found.id : use.fixed);
    // Zwei Werte, von denen nur einer weitergeführt wird (auch ein abweichender aus data.json), werden gemeldet.
    if (found.notice === "conflict" || tokenLoad.conflict) new Notice(t("notice.tokenConflict"), 10000);
    // Bringt die Datei selbst ein Token mit, gilt das; dann ist nichts einzugeben.
    if (found.notice === "target" && tokenLoad.value === "") new Notice(t("notice.tokenServerChanged", redactUrlCredentials(settings.serverUrl)), 10000);
    settings.apiToken = tokenLoad.value;
    this.tokenInFile = tokenLoad.persisted !== "";
    if (this.tokenInFile) new Notice(t("notice.tokenInFile"), 10000);
    // Leer gelesen (auch: unlesbar) gilt als Stand: sonst löschte das nächste Speichern den Eintrag.
    this.storedToken = tokenLoad.state === "keychain" || tokenLoad.state === "cleaned" || tokenLoad.state === "migrated" || tokenLoad.state === "empty" ? tokenLoad.value : null;
    if (tokenLoad.state === "migrated") settings.secretId = use.fixed;
    if (tokenLoad.error !== undefined) console.warn(`[paperless-storage] API token stays in data.json — ${tokenLoad.error}`);
    return { settings, dirty: tokenLoad.dirty || salt.changed || found.changed };
  }

  private hasSecret(id: string): boolean {
    try {
      return (this.secretStore.get(id) ?? "") !== "";
    } catch {
      // Unlesbar: als vorhanden führen, damit die Verknüpfung stehen bleibt.
      return true;
    }
  }

  /** Die Kennung, unter die die Geheimnis-Zeile schreibt. */
  tokenSecretId(): string {
    this.settings.vaultSalt = ensureVaultSalt(this.settings.vaultSalt).salt;
    return this.tokenUse(this.settings).fixed;
  }

  /** Wofür der Token gilt: für den Server, zu dem er eingegeben wurde. */
  private tokenUse(settings: PaperlessSettings): SecretUse {
    return { account: "api-token", target: secretTarget(settings.serverUrl), fixed: secretIdWithin(PLUGIN_ID, "api-token", settings.vaultSalt) };
  }

  /** Der Nutzer hat den Token in der Zeile gesetzt oder geleert: ab jetzt gilt nur die Kennung des Vaults, die alte wird nicht mehr übernommen. */
  async setToken(value: string): Promise<void> {
    this.settings.apiToken = value;
    this.settings.apiTokenCleared = value === "";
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
    // Nach onLayoutReady: der Griff liest die Dokumente des Workspace, auch das des Datei-Explorers.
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
    claimExtensions(this.plugin, ["paperless"], VIEW_TYPE_PAPERLESS, (_extension, e) => { console.warn("[paperless-storage] could not claim '.paperless' as a file view:", e); });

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
   *  Erster Aufruf installiert das Stylesheet, jeder weitere aktualisiert es. Ziel sind die
   *  Dokumente des Workspace, nicht `activeDocument` — das waere im
   *  ausgelagerten Einstellungsfenster (Obsidian >=1.13) oder einem Pop-out das falsche. */
  applyCacheFolderVisibility(): void {
    const folder = resolveCacheFolder(this.settings);
    const hide = this.settings.hideCacheFolder;
    if (this.folderHide) {
      this.folderHide.update(folder, hide);
      return;
    }
    // Kosmetisch: ein Fehler beim Anhaengen darf das Laden nie abbrechen (Kit meldet ihn hier).
    this.folderHide = installFolderHide(this.app, folder, hide, (e) => {
      console.warn("paperless-storage: Cache-Ordner konnte nicht ausgeblendet werden", e);
    });
  }

  async saveSettings(): Promise<void> {
    // Token in den Schluesselbund, data.json ohne ihn; im Speicher bleibt er (nur Zeilenumbrueche
    // entfernt, wie der Schluesselbund es tut). Verweigert der Schluesselbund den Wert, bleibt er in
    // data.json (Klartext mit Warnung, kein stiller Verlust).
    // Ein unveränderter Token wird nicht geschrieben: sonst löschte ein Speichern mit leer gelesenem Feld den Eintrag.
    const fixed = this.tokenSecretId();
    // Ein hier geänderter Server nimmt den Token mit. Kennt das Gerät für ihn schon einen, gilt dieser: neu lesen, sonst schriebe das Speichern unten den des vorigen Servers darüber.
    if (this.secrets.follow([this.tokenUse(this.settings)]).length > 0) this.settings.apiToken = this.storedToken = this.secretStore.get(fixed) ?? "";
    let persisted = "";
    if (this.settings.apiToken !== this.storedToken) {
      const stored = persistSecretValue(this.settings.apiToken, this.secretStore, fixed);
      this.settings.apiToken = stored.value;
      persisted = stored.persisted;
      if (stored.error !== undefined) console.warn(`[paperless-storage] API token ${stored.state === "kept" ? "stays in data.json" : "could not be updated"} — ${stored.error}`);
      else {
        this.storedToken = stored.value;
        this.settings.secretId = fixed;
      }
    }
    this.tokenInFile = persisted !== "";
    await this.plugin.saveData({ ...this.settings, apiToken: persisted });
  }
}
