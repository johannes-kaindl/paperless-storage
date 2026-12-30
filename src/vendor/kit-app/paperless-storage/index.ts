// vendored from obsidian-kit@0.172.0, src/apps/paperless-storage/index.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Paperless Storage als App im Kit: bettet Dokumente aus paperless-ngx per API-Token ein (`![[x.paperless]]`, FileView, lokaler Cache, Befehle, Einstellungs-Tab).
 *  Das Plugin im Repo traegt nur Manifest, `main.ts` (Klasse `extends Plugin`, ruft `mountPaperlessStorage`) und `styles.css` (Kopie von `PAPERLESS_STORAGE_CSS` aus `styles.ts`; der Index exportiert die Konstante nicht, sonst stuende das CSS auch in `main.js`).
 *  Kein Export ueber das Haupt-Barrel; vendort wird `src/apps/paperless-storage/` ueber `tools/kit-sync` nach `src/vendor/kit-app/paperless-storage/`. */
import type { Plugin } from "obsidian";
import { initPluginLanguage } from "../../kit-obsidian/plugin-language";
import { PAPERLESS_STORAGE_STRINGS, START_OVER } from "./strings";
import { PaperlessStorageController } from "./obsidian/app";
import { watchExternalSettings } from "../../kit-obsidian/external-settings";

export { PAPERLESS_STORAGE_STRINGS, PAPERLESS_STORAGE_STRINGS_EN, PAPERLESS_STORAGE_STRINGS_DE } from "./strings";
export { PaperlessStorageController } from "./obsidian/app";
export { VIEW_TYPE_PAPERLESS } from "./obsidian/file-view";

/** Registriert Texte, Einstellungen, Einstellungs-Tab, Einbettung, FileView und Befehle. Rueckgabe ist der Controller (Zustand und Ablaeufe)
 *  fuer Verdrahtungstest und GUI-Smoke. Aufrufort: `onload`. */
export async function mountPaperlessStorage(plugin: Plugin): Promise<PaperlessStorageController> {
  // Sprache einmalig beim onload, vor Befehlen und Einstellungs-Tab (PROF-OBS-07).
  initPluginLanguage({ strings: PAPERLESS_STORAGE_STRINGS });
  const controller = new PaperlessStorageController(plugin);
  // Vor dem ersten loadData: Sync vom anderen Gerät neu einlesen (Kit `external-settings`).
  const external = watchExternalSettings(plugin, () => controller.settings, (data) => { controller.reloadSettings(data); }, { startOver: START_OVER });
  await external.start(() => controller.load());
  return controller;
}
