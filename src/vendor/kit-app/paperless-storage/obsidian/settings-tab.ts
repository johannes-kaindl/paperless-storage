// vendored from obsidian-kit@0.178.0, src/apps/paperless-storage/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Einstellungs-Tab ist deklarativ: `getSettingDefinitions()` ist die einzige Definition, der Host
// zeichnet daraus (Floor 1.15.1, kein `display()`). Die Seite kommt aus der Kit-Übersicht (Einstellungs-
// Angleichung Runde 2): Fachbereich „Dokumente“, dann Ablage und Verbindung. API-Token, Ordner-Ausblenden und
// Verbindungstest sind Kit-Zeilen; nur die nullbare Einbett-Höhe bleibt ein `render`-Hatch (ein Zahlenfeld, das
// leer „Obsidian-Vorgabe“ heißt, hat keine deklarative Entsprechung).
import {
  PluginSettingTab,
  Setting,
  type Plugin,
  type SettingDefinitionItem,
} from "obsidian";
import type { PaperlessSettings } from "../core/settings";
import { isConfigured, PLUGIN_ID, resolveCacheFolder, DEFAULT_SETTINGS } from "../core/settings";
import { createConnectionTest, type ConnectionTestResult } from "../../../kit-obsidian/connection-test-setting";
import { folderHideSettingDefinition } from "../../../kit-obsidian/folder-hide";
import type { SecretStore } from "../../../kit/secrets";
import { secretSettingDefinition } from "../../../kit-obsidian/secret-setting";
import { installSettingsOverviewRefresh, settingsOverviewDefinitions, type SettingsArea } from "../../../kit-obsidian/settings-overview";
import { refreshSettingsTab } from "../../../kit-obsidian/settings_walker";
import { getLang, t } from "../../../kit/i18n";

export interface SettingsHost {
  /** Der Schlüsselbund, wie er auf diesem Gerät gilt (`DeviceSecrets.store`); `null`, wenn es keinen gibt. */
  readonly secretStore: SecretStore | null;
  tokenSecretId(): string;
  /** Der Token steht im Klartext in data.json, weil der Schlüsselbund ihn nicht nahm. */
  readonly tokenInFile: boolean;
  setToken(value: string): Promise<void>;
  settings: PaperlessSettings;
  saveSettings(): Promise<void>;
  /** Wendet den aktuellen hideCacheFolder-Zustand sofort an (kein Neustart nötig). */
  applyCacheFolderVisibility(): void;
  /** Prueft Server-URL und Token mit einer Suchanfrage; das Ergebnis steht unter der Zeile (Kit-Verbindungstest). */
  testConnection(): Promise<ConnectionTestResult>;
}

export class PaperlessSettingTab extends PluginSettingTab {
  /** Einmal je Tab: so überleben Ergebnis und laufender Test ein `update()`. */
  private readonly connectionTest;

  constructor(
    plugin: Plugin,
    private readonly host: SettingsHost,
  ) {
    super(plugin.app, plugin);
    this.connectionTest = createConnectionTest({
      test: () => this.host.testConnection(),
      name: t("settings.test"),
      desc: t("settings.test.desc"),
      lang: getLang(),
    });
    installSettingsOverviewRefresh(this, () => this.areas());
  }

  // ── Die eine Wahrheit ────────────────────────────────────────────────────
  // Der Generic-Parameter bindet jeden `key` an ein echtes Settings-Feld: ein
  // Tippfehler bricht den Build, statt zur Laufzeit stumm ins Leere zu greifen.
  getSettingDefinitions(): SettingDefinitionItem<keyof PaperlessSettings>[] {
    // UI-STANDARD §8: die Hilfe-Zeile steht vor jeder anderen Zeile (die Übersicht setzt sie).
    return settingsOverviewDefinitions({ help: { repo: PLUGIN_ID }, areas: this.areas(), lang: getLang() }) as SettingDefinitionItem<keyof PaperlessSettings>[];
  }

  private areas(): SettingsArea[] {
    const lang = getLang();
    const settings = this.host.settings;
    return [
      { kind: "fach", name: t("settings.area.documents"), desc: t("settings.area.documentsDesc"), items: [
        {
          name: t("settings.version"),
          desc: t("settings.version.desc"),
          control: {
            type: "dropdown",
            key: "fileVersion",
            options: { archive: t("settings.version.archive"), original: t("settings.version.original") },
          },
        },
        {
          name: t("settings.height"),
          desc: t("settings.height.desc"),
          render: (setting) => this.renderEmbedHeight(setting),
        },
      ] },
      { kind: "storage", items: [
        {
          name: t("settings.cache"),
          desc: t("settings.cache.desc"),
          control: { type: "folder", key: "cacheFolder", placeholder: t("settings.cache.placeholder") },
        },
        // Vorgabe „ausgeblenden“ bleibt (D6): den Cache verwaltet das Plugin, der Mensch bearbeitet ihn nicht.
        folderHideSettingDefinition({
          key: "hideCacheFolder",
          defaultValue: DEFAULT_SETTINGS.hideCacheFolder,
          folder: lang === "de" ? "Cache-Ordner" : "cache folder",
          path: resolveCacheFolder(settings),
          lang,
        }),
      ] },
      {
        kind: "connection",
        status: () => (isConfigured(this.host.settings) ? null : "warning"),
        displayValue: () => (isConfigured(this.host.settings) ? this.host.settings.serverUrl.trim() : t("settings.status.notConfigured")),
        items: [
          {
            name: t("settings.url"),
            desc: t("settings.url.desc"),
            control: { type: "text", key: "serverUrl", placeholder: t("settings.url.placeholder") },
          },
          {
            name: t("settings.insecureHttp"),
            desc: t("settings.insecureHttp.desc"),
            control: { type: "toggle", key: "allowInsecureHttp", defaultValue: false },
          },
          secretSettingDefinition({
            name: t("settings.token"),
            desc: this.host.tokenInFile ? `${t("settings.token.desc")} ${t("settings.token.inFile")}` : t("settings.token.desc"),
            store: this.host.secretStore,
            id: this.host.tokenSecretId(),
            value: () => this.host.settings.apiToken,
            // Schon beim Tippen: Beim Verlassen des Felds rutschte die Zeile darunter weg, während jemand auf „Testen“ drückt.
            onInput: () => { this.connectionTest.reset(); },
            onChange: async (value) => {
              const wasConfigured = isConfigured(this.host.settings);
              await this.host.setToken(value);
              // Der Schlüsselbund hat den Wert erst beim Verlassen des Felds: erst dann kann sich das Warnzeichen ändern.
              if (wasConfigured !== isConfigured(this.host.settings)) refreshSettingsTab(this);
            },
            // Der Schlüsselbund ließ den Eintrag nicht löschen: die Kopie in data.json und im Speicher geht trotzdem.
            onClearFailed: () => this.host.setToken(""),
            lang,
          }),
          this.connectionTest.definition(),
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    return (this.host.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    (this.host.settings as unknown as Record<string, unknown>)[key] = value;
    await this.host.saveSettings();
    if (key === "hideCacheFolder" || key === "cacheFolder") this.host.applyCacheFolderVisibility();
    // Eine andere Adresse macht ein früheres Testergebnis falsch.
    if (key === "serverUrl" || key === "allowInsecureHttp") this.connectionTest.reset();
  }

  // ── Render-Hatch ─────────────────────────────────────────────────────────

  private renderEmbedHeight(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder(t("settings.height.placeholder"))
        .setValue(this.host.settings.embedHeight === null ? "" : String(this.host.settings.embedHeight))
        .onChange(async (value) => {
          const trimmed = value.trim();
          const n = Number(trimmed);
          this.host.settings.embedHeight =
            trimmed === "" || !Number.isFinite(n) || n <= 0 ? null : Math.round(n);
          await this.host.saveSettings();
        }),
    );
  }
}
