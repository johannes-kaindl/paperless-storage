// vendored from obsidian-kit@0.171.0, src/obsidian/folder-hide.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Hängt das Ausblende-Stylesheet aus `pure/folder-hide` an ein Dokument — per Constructable
 *  Stylesheet, weil ein `<style>`-Element die Store-Lint-Regel `no-forbidden-elements` verletzt.
 *
 *  **Welche Dokumente:** alle des Arbeitsbereichs (`workspace-documents`), auch die beiden Seitenleisten. Bis 0.169.0 hing das Blatt nur an `rootSplit.doc`; am iPhone liegt der Datei-Explorer
 *  aber in einem eigenen Dokument, dort blieb jeder Ordner sichtbar (gemessen 2026-12-25, Obsidian 1.16.2, Shadow Tree 0.6.2). Deshalb bekommt die Funktion die App und kein Dokument.
 *  `activeDocument` ist nie das Ziel: beim Laden kann es auf ein wiederhergestelltes Pop-out zeigen (slide-deck, CHANGELOG 0.5.0 und 0.6.1, Windows).
 *
 *  **Wann aufrufen:** einmal nach `onLayoutReady` installieren, `update` in `saveSettings()` —
 *  nicht im Setter des Schalters, sonst greift ein geänderter Ordnername erst nach dem nächsten
 *  Umschalten. `remove` in `onunload` (bzw. per `this.register(() => h.remove())`).
 *  Ob der Ordner anfangs ausgeblendet ist, entscheidet das Plugin (vault-crews: aus,
 *  slide-deck: an) — das Kit hat keinen Default.
 *
 *  **Die Einstellungszeile** dazu (Einstellungs-Angleichung Runde 1, D6) ist `folderHideSettingDefinition`: ein Wortlaut mit dem Ordner im Namen („Crew-Ordner im Datei-Explorer ausblenden“) statt sechs eigener,
 *  Schlüssel und Vorgabe bleiben beim Plugin. `folder` ist die Bezeichnung des Ordners im Satz (englisch klein, etwa `crew folder`), `path` sein aktueller Pfad für die Beschreibung.
 *
 *  Kosmetisch und deshalb nie ein Grund, das Laden abzubrechen: ohne Constructable Stylesheets
 *  (Safari/iOS < 16.4) ist der Griff ein No-op, Fehler gehen an `onError` statt nach oben. */
import type { App, SettingDefinitionControl } from "obsidian";
import { buildHideCss } from "../pure/folder-hide";
import { installWorkspaceSheet } from "./workspace-documents";

export interface FolderHideHandle {
  /** `false` ohne Constructable Stylesheets — dann bleibt der Ordner sichtbar. */
  readonly supported: boolean;
  update(folder: string | readonly string[], hide: boolean): void;
  remove(): void;
}

export function installFolderHide(
  app: App,
  folder: string | readonly string[],
  hide: boolean,
  onError: (e: unknown) => void = () => {},
): FolderHideHandle {
  // Auch ein Ordner, der kein Text ist (`null` in einer von Hand geänderten data.json), bricht das Laden nicht ab: dann bleibt alles sichtbar.
  const css = (f: string | readonly string[], h: boolean): string => { try { return buildHideCss(f, h); } catch (e) { onError(e); return ""; } };
  const sheet = installWorkspaceSheet(app, css(folder, hide), onError);
  return {
    supported: sheet.supported,
    update: (f, h) => { sheet.update(css(f, h)); },
    remove: () => { sheet.remove(); },
  };
}

export interface FolderHideTexts {
  /** `{folder}`. */
  name: string;
  desc: string;
  /** Beschreibung mit bekanntem Pfad; `{path}`. */
  descWithPath: string;
}

export const FOLDER_HIDE_TEXTS_EN: FolderHideTexts = {
  name: "Hide {folder} in the file explorer",
  desc: "Display only: the folder stays in your vault and still syncs, the file explorer just does not show it.",
  descWithPath: "Display only: the folder “{path}” stays in your vault and still syncs, the file explorer just does not show it.",
};

export const FOLDER_HIDE_TEXTS_DE: FolderHideTexts = {
  name: "{folder} im Datei-Explorer ausblenden",
  desc: "Nur die Anzeige: Der Ordner bleibt im Vault und wird weiter synchronisiert, der Datei-Explorer zeigt ihn nur nicht.",
  descWithPath: "Nur die Anzeige: Der Ordner „{path}“ bleibt im Vault und wird weiter synchronisiert, der Datei-Explorer zeigt ihn nur nicht.",
};

export interface FolderHideSettingOptions {
  /** Einstellungsschlüssel des Plugins. */
  key: string;
  defaultValue: boolean;
  /** Bezeichnung des Ordners im Namen der Zeile, etwa `crew folder` oder `Crew-Ordner`. */
  folder: string;
  /** Aktueller Pfad; steht dann in der Beschreibung. */
  path?: string;
  lang?: "en" | "de";
  texts?: Partial<FolderHideTexts>;
}

/** Die Einstellungszeile „Ordner im Datei-Explorer ausblenden“. Anwenden bleibt `FolderHideHandle.update` in `saveSettings()`. */
export function folderHideSettingDefinition(opts: FolderHideSettingOptions): SettingDefinitionControl {
  const base = opts.lang === "de" ? FOLDER_HIDE_TEXTS_DE : FOLDER_HIDE_TEXTS_EN;
  const path = opts.path?.trim() ?? "";
  return {
    name: (opts.texts?.name ?? base.name).replace("{folder}", () => opts.folder),
    desc: path === "" ? opts.texts?.desc ?? base.desc : (opts.texts?.descWithPath ?? base.descWithPath).replace("{path}", () => path),
    control: { type: "toggle", key: opts.key, defaultValue: opts.defaultValue },
  };
}
