// vendored from obsidian-kit@0.131.0, src/obsidian/file-embed.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** `file-embed` — eigene Dateiendungen als `![[datei.ext]]` einbetten und Obsidians eigenen PDF-Viewer auf eine Vault-Datei ansetzen (Welle 41, Umzug paperless-storage).
 *
 *  Beides läuft über `app.embedRegistry`, eine **inoffizielle** API (nicht in `obsidian.d.ts`). Sie ist der einzige zuverlässige Weg für echte Datei-Einbettungen: Der Markdown-Postprozessor läuft vor Obsidians Embed-Laden und greift nicht.
 *  Deshalb Feature-Detection vor jedem Zugriff und eine eigene, schmale Typ-Deklaration: Verschwindet die API, fehlen die Einbettungen, das Plugin lädt weiter. Signatur geprüft gegen obsidian-typings: Der Creator bekommt die Datei, `loadFile()` ist parameterlos.
 *
 *  - `registerFileEmbed(app, extension, creator)`: `{ ok: true, unregister }`, oder `{ ok: false, reason }` mit `"unavailable"` (Registry fehlt) bzw. `"taken"` (Endung schon belegt; die fremde Registrierung bleibt). Die Abmeldung gehört an `plugin.register`, sonst hält die Registry nach dem Entladen tote Creator.
 *  - `embedPdfFile(app, containerEl, file, parent)`: zeigt `file` mit Obsidians PDF-Einbettung in `containerEl` und hängt sie als Kind an `parent` (ohne `addChild` läuft `loadFile()` durch und rendert nichts, gemessen 2026-08-06 an paperless-storage). `false`, wenn der Viewer fehlt; dann ist `containerEl` unberührt.
 *
 *  Grenze: Der PDF-Viewer setzt nach dem Laden selbst eine Höhe auf `containerEl`; wer eine feste Höhe will, hält sie selbst nach (paperless-storage `applyEmbedHeight`). Herkunft: paperless-storage `src/obsidian/embed.ts` und `render-core.ts`; 3d-codeblocks `src/obsidian/embed.ts` trägt dieselbe Registrierung noch selbst. */
import type { App, Component, TFile } from "obsidian";

export interface FileEmbedContext {
  app: App;
  containerEl: HTMLElement;
  /** Angezeigter Text der Einbettung; bei `![[x|250]]` steht hier die Angabe. */
  linktext?: string;
  sourcePath?: string;
}

export interface FileEmbedComponent {
  loadFile(): void;
}

export type FileEmbedCreator = (context: FileEmbedContext, file: TFile, subpath?: string) => FileEmbedComponent;

export type FileEmbedResult = { ok: true; unregister: () => void } | { ok: false; reason: "unavailable" | "taken" };

/** Die Form, die das Kit von `app.embedRegistry` annimmt. */
interface EmbedRegistryHost {
  isExtensionRegistered?(extension: string): boolean;
  registerExtension?(extension: string, creator: FileEmbedCreator): void;
  unregisterExtension?(extension: string): void;
  embedByExtension?: Record<string, FileEmbedCreator | undefined>;
}

function registryOf(app: App): EmbedRegistryHost | undefined {
  return (app as unknown as { embedRegistry?: EmbedRegistryHost }).embedRegistry;
}

/** Registriert `extension` (ohne Punkt) bei Obsidians Einbettungs-Registry. */
export function registerFileEmbed(app: App, extension: string, creator: FileEmbedCreator): FileEmbedResult {
  const registry = registryOf(app);
  if (!registry || typeof registry.registerExtension !== "function") return { ok: false, reason: "unavailable" };
  if (registry.isExtensionRegistered?.(extension)) return { ok: false, reason: "taken" };
  registry.registerExtension(extension, creator);
  return { ok: true, unregister: () => registry.unregisterExtension?.(extension) };
}

/** Zeigt eine PDF-Datei des Vaults mit Obsidians eigenem Viewer in `containerEl`; `false`, wenn er fehlt. */
export function embedPdfFile(app: App, containerEl: HTMLElement, file: TFile, parent: Component): boolean {
  const creator = registryOf(app)?.embedByExtension?.["pdf"];
  if (!creator) return false;
  const child = creator({ app, containerEl, linktext: file.path, sourcePath: file.path }, file);
  parent.addChild(child as unknown as Component);
  child.loadFile();
  return true;
}
