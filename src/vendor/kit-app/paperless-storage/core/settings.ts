// vendored from obsidian-kit@0.172.0, src/apps/paperless-storage/core/settings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Cache-Ordner folgt dem vim-dojo-Muster (`missionFolder: '_neurovim/'`):
// Unterstrich-Praefix im Vault-Root, frei konfigurierbar. Eine leere Eingabe faellt
// auf den Default zurueck, statt Dateien im Vault-Root zu materialisieren.
import { normalizeVaultDir } from "../../../pure/vault-path";
import type { PaperlessConfig } from "../../../kit/paperless-api";

export type FileVersion = "archive" | "original";

export interface PaperlessSettings {
  serverUrl: string;
  apiToken: string;
  /** Der Token wurde bewusst geleert (wandert per Sync): Ein anderes Gerät holt seinen Klartext-Altwert dann nicht zurück. */
  apiTokenCleared: boolean;
  /** Den Token auch über unverschlüsseltes http an fremde Rechner schicken (Heimnetz). */
  allowInsecureHttp: boolean;
  cacheFolder: string;
  hideCacheFolder: boolean;
  fileVersion: FileVersion;
  /** `null` = Obsidian-Default-Hoehe fuer Embeds, sonst Pixelwert. */
  embedHeight: number | null;
  /** Vault-Salz der Schlüsselbund-Kennung (Kit `ensureVaultSalt`, kein Geheimnis). */
  vaultSalt: string;
  /** Schlüsselbund-Kennung, unter der der Token liegt; `""` ohne. */
  secretId: string;
  /** Frühere Kennung, aus der er übernommen wurde; gilt für weitere Geräte (`adoptLinkedSecret`). */
  previousSecretId: string;
}

/** Die ID dieses Plugins (manifest.json): fuer den Einstellungs-Tab und als Absender gegenueber `filename-sanitizer`. */
export const PLUGIN_ID = "paperless-storage";

/** Die frühere, für alle Vaults gleiche Kennung; wird nur noch übernommen (die heutige trägt das Vault-Salz, `obsidian/app.ts`). */
export const API_TOKEN_SECRET_ID = "paperless-storage-api-token";

export const DEFAULT_SETTINGS: PaperlessSettings = {
  serverUrl: "",
  apiToken: "",
  apiTokenCleared: false,
  allowInsecureHttp: false,
  cacheFolder: "_paperless-storage/",
  hideCacheFolder: true,
  fileVersion: "archive",
  embedHeight: null,
  vaultSalt: "",
  secretId: "",
  previousSecretId: "",
};

// mergeSettings lag hier bis 0.27.0 als reiner Spread. Es kommt jetzt aus dem Kit
// (code-kit `pure/settings`) und ist zweiparametrig: mergeSettings(DEFAULT_SETTINGS, raw).

/** Normalisierter Ordner ohne fuehrende/abschlieszende Schraegstriche. */
export function resolveCacheFolder(settings: PaperlessSettings): string {
  const raw = settings.cacheFolder.trim();
  // `.` und `./` meinen die Wurzel: auch sie fallen auf die Vorgabe.
  const own = raw.replace(/^(\.(\/|$))+/, "");
  const chosen = own === "" ? DEFAULT_SETTINGS.cacheFolder : own;
  // Die Vault-Wurzel ist kein Cache-Ordner: Kit `ManagedCacheFolder` schreibt dort nicht, und geleert wurde sie nie.
  return normalizeVaultDir(chosen) || normalizeVaultDir(DEFAULT_SETTINGS.cacheFolder);
}

export function isConfigured(settings: PaperlessSettings): boolean {
  return settings.serverUrl.trim() !== "" && settings.apiToken.trim() !== "";
}

/** Die Verbindung, wie die Anfragen-Bauer aus code-kit sie erwarten; ohne den Schalter geht kein Token über fremdes http. */
export function paperlessConfig(settings: PaperlessSettings): PaperlessConfig {
  return { serverUrl: settings.serverUrl, apiToken: settings.apiToken, allowInsecureHttp: settings.allowInsecureHttp === true };
}
