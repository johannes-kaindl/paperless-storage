// vendored from obsidian-kit@0.171.0, src/obsidian/workspace-documents.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Die Dokumente, in denen Obsidians Arbeitsbereich liegt: Hauptfenster, beide Seitenleisten und jedes Fenster mit einem Datei-Explorer, jedes Dokument einmal.
 *
 *  **Warum nicht nur `rootSplit.doc`:** Am iPhone hat jede Seitenleiste ihr eigenes Dokument (gemessen 2026-12-25, Obsidian 1.16.2: `about:blank#sidebar-left` und `#sidebar-right`). Ein Stylesheet oder ein Zuhörer,
 *  der nur am Hauptdokument hängt, erreicht den Datei-Explorer dort nicht: `folder-hide` blendete keinen Ordner aus. Am Mac liegt alles in einem Dokument, auch in der mobilen Emulation; der Fehler zeigt sich nur am Gerät.
 *  Obsidians eigene Stylesheets und `styles.css` der Plugins stehen in den Seitenleisten, nur `adoptedStyleSheets` und Zuhörer am Dokument nicht. `leftSplit.doc` gibt es dort nicht, deshalb `containerEl.ownerDocument`.
 *
 *  **Nicht `activeDocument`:** Beim Laden kann es auf ein wiederhergestelltes Pop-out zeigen (slide-deck 0.4.0, Windows). */
import type { App, EventRef } from "obsidian";

interface SplitLike { doc?: Document; containerEl?: { ownerDocument?: Document; parentNode?: Node | null } }

export function workspaceDocuments(app: App): Document[] {
  const ws = app.workspace as unknown as {
    rootSplit?: SplitLike; leftSplit?: SplitLike; rightSplit?: SplitLike;
    getLeavesOfType?: (type: string) => { view?: SplitLike }[] | undefined;
  };
  const found = new Set<Document>();
  const add = (doc: Document | null | undefined): void => { if (doc) found.add(doc); };
  add(ws.rootSplit?.doc ?? ws.rootSplit?.containerEl?.ownerDocument);
  for (const split of [ws.leftSplit, ws.rightSplit]) add(split?.containerEl?.ownerDocument);
  for (const leaf of ws.getLeavesOfType?.("file-explorer") ?? []) add(leaf.view?.containerEl?.ownerDocument);
  return [...found];
}

/** Worin die beiden Seitenleisten gerade hängen. */
function sidebarParents(app: App): Node[] {
  const ws = app.workspace as unknown as { leftSplit?: SplitLike; rightSplit?: SplitLike };
  return [ws.leftSplit, ws.rightSplit].flatMap((split) => split?.containerEl?.parentNode ?? []);
}

/** Ruft `attach` für jedes Dokument aus {@link workspaceDocuments} einmal auf, auch für später dazukommende, und die Rückgabe von `attach`, wenn das Dokument wegfällt oder alles endet.
 *  Ein Wurf geht an `onError`, die übrigen Dokumente laufen weiter. Rückgabe: alles abnehmen.
 *
 *  **Wann neu abgeglichen wird:** bei `layout-change` und sobald eine Seitenleiste ihr Elternelement wechselt. Obsidian 1.16.2 hängt sie in ein anderes Dokument um, ohne ein Ereignis auszulösen: wenn iOS das Fenster der Leiste
 *  neu aufbaut (`pagehide`), wenn jemand die native Oberfläche umschaltet und wenn das Fenster unter Android erst nach dem Start aufgeht (am Programmtext gelesen, 2026-12-25). Das alte Elternelement verliert dabei immer ein Kind. */
export function eachWorkspaceDocument(app: App, attach: (doc: Document) => () => void, onError: (e: unknown) => void): () => void {
  const attached = new Map<Document, () => void>();
  const detach = (doc: Document): void => {
    const undo = attached.get(doc);
    attached.delete(doc);
    try { undo?.(); } catch (e) { onError(e); }
  };
  const moved = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => { sync(); });
  const sync = (): void => {
    moved?.disconnect();
    for (const parent of sidebarParents(app)) moved?.observe(parent, { childList: true });
    const now = new Set(workspaceDocuments(app));
    for (const doc of [...attached.keys()]) if (!now.has(doc)) detach(doc);
    for (const doc of now) {
      if (attached.has(doc)) continue;
      // Vor dem Aufruf eingetragen: Ein Dokument, das wirft, meldet sich einmal und nicht bei jeder Änderung des Layouts.
      attached.set(doc, () => undefined);
      try { attached.set(doc, attach(doc)); } catch (e) { onError(e); }
    }
  };
  const ref = app.workspace.on("layout-change", sync) as EventRef | undefined;
  sync();
  return () => {
    moved?.disconnect();
    if (ref) app.workspace.offref(ref);
    for (const doc of [...attached.keys()]) detach(doc);
  };
}

export interface WorkspaceSheet {
  /** `false`, wenn das Hauptdokument keine Constructable Stylesheets kennt (Safari/iOS < 16.4); dann geschieht nichts. */
  readonly supported: boolean;
  update(css: string): void;
  remove(): void;
}

/** Ein Stylesheet in jedem Dokument des Arbeitsbereichs. Je Dokument ein eigenes, gebaut mit dessen `CSSStyleSheet`: Ein Blatt aus einem anderen Dokument zu übernehmen wirft `NotAllowedError`.
 *  Fremde Blätter bleiben stehen. Fehler gehen an `onError`, nie nach oben. */
export function installWorkspaceSheet(app: App, css: string, onError: (e: unknown) => void): WorkspaceSheet {
  const sheetClass = (doc: Document | undefined): (new () => CSSStyleSheet) | null => {
    const Sheet = doc?.defaultView?.CSSStyleSheet;
    return doc && Sheet && "replaceSync" in Sheet.prototype && "adoptedStyleSheets" in doc ? Sheet : null;
  };
  const supported = sheetClass(workspaceDocuments(app)[0]) !== null;
  const sheets = new Set<CSSStyleSheet>();
  let current = css;
  let stop: (() => void) | null = eachWorkspaceDocument(app, (doc) => {
    const Sheet = sheetClass(doc);
    if (Sheet === null) return () => undefined;
    const sheet = new Sheet();
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    sheets.add(sheet);
    const undo = (): void => {
      sheets.delete(sheet);
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
    };
    try { sheet.replaceSync(current); } catch (e) { onError(e); }
    return undo;
  }, onError);
  return {
    supported,
    update: (next) => {
      current = next;
      for (const sheet of sheets) try { sheet.replaceSync(next); } catch (e) { onError(e); }
    },
    remove: () => { stop?.(); stop = null; },
  };
}
