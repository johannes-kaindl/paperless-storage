// vendored from obsidian-kit@0.117.1, src/apps/paperless-storage/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Paperless Storage — das CSS des Plugins. Das Kit injiziert kein CSS: das Plugin kopiert `PAPERLESS_STORAGE_CSS` in seine `styles.css` mit Kopf; der Verdrahtungstest des Plugins vergleicht beide.
import { STATUS_INDICATOR_CSS } from "../../kit-obsidian/status-indicator";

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
export const PAPERLESS_STORAGE_CSS: string = [STATUS_INDICATOR_CSS.trim(), PAPERLESS_STORAGE_MESSAGE_CSS].join("\n") + "\n";
