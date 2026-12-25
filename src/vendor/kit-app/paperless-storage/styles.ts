// vendored from obsidian-kit@0.169.0, src/apps/paperless-storage/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Paperless Storage — das CSS des Plugins. Das Kit injiziert kein CSS: das Plugin kopiert `PAPERLESS_STORAGE_CSS` in seine `styles.css` mit Kopf; der Verdrahtungstest des Plugins vergleicht beide.
import { MODAL_TITLE_CSS } from "../../kit-obsidian/confirm";
import { STATUS_INDICATOR_CSS } from "../../kit-obsidian/status-indicator";
import { SETTING_BODY_HOST_CSS } from "../../kit-obsidian/setting-body-host";
import { SETTINGS_OVERVIEW_CSS } from "../../kit-obsidian/settings-overview";
import { SETTING_STATUS_CSS } from "../../kit-obsidian/setting-status";
import { VERSION_LIST_CSS } from "../../kit-obsidian/version-list";
import { REDLINE_CSS } from "../../kit-obsidian/redline";
import { SNAPSHOT_BROWSER_CSS } from "../../kit-obsidian/snapshot-browser";

/** Der Meldungskasten (Praefix `paperless-storage-`) um den Status-Indikator des Kits; nur Theme-Variablen, kein `!important`, kein `:has()` (UI-STANDARD §3). */
export const PAPERLESS_STORAGE_MESSAGE_CSS = `.paperless-storage-message {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--size-4-2);
  padding: var(--size-4-3);
  background-color: var(--background-secondary);
  border-radius: var(--radius-s);
}
.paperless-storage-status { flex: 1 1 auto; }
.paperless-storage-message-action { flex: 0 0 auto; }`;

/** Alles, was in die `styles.css` des Plugins gehoert: der Status-Indikator des Kits (wortgleich) und der Meldungskasten. */
export const PAPERLESS_STORAGE_CSS: string = [MODAL_TITLE_CSS.trim(), SETTING_BODY_HOST_CSS.trim(), STATUS_INDICATOR_CSS.trim(), PAPERLESS_STORAGE_MESSAGE_CSS, SETTINGS_OVERVIEW_CSS.trim(), SETTING_STATUS_CSS.trim(), VERSION_LIST_CSS.trim(), REDLINE_CSS.trim(), SNAPSHOT_BROWSER_CSS.trim()].join("\n") + "\n";
