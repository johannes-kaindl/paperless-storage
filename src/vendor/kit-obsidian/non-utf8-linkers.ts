// vendored from obsidian-kit@0.178.0, src/obsidian/non-utf8-linkers.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Herkunft: obsidian-kit selbst (Welle 44, Posten a2; Task „Verschieben schreibt verlinkende Nicht-UTF-8-Notizen neu und zerstört Umlaute“). Träger: `apps/vault-crews/obsidian/vault-port`
// (Vorprüfung von `note.move`) und `obsidian/run-snapshot` (Vorprüfung beim Zurückschieben eines Zugs).
//
// Zieht `fileManager.renameFile` Verweise nach, liest Obsidian jede verlinkende Notiz als UTF-8 und schreibt sie neu (gemessen an 1.15.1, Pilot `zug-bytes`): Eine Latin-1-Notiz mit einem
// Verweis auf die verschobene Datei verliert dabei ihre Umlaute (U+FFFD), und kein Schnappschuss hält ihre Bytes. Wer verschiebt, ruft vorher `nonUtf8Linkers` und verschiebt nicht, wenn die
// Liste nicht leer ist: Es ist die einzige Stelle, an der sich der Schaden vermeiden lässt, nachher sind die Bytes weg.
//
// Mit dem Ziel des Zugs entscheidet dieselbe Rechnung wie beim Nachzug (`notes-rewritten-by-move`): Ein eindeutiges `[[a]]`, das stehen bleibt, hält den Zug nicht auf, ein Verweis, der nach dem Zug auf eine
// gleichnamige andere Datei fiele, schon. Ohne Ziel (der Aufrufer kennt es noch nicht) zählt vorsichtig jede Quelle aus `metadataCache.resolvedLinks` (Quelle → Ziel → Anzahl). Beides ist nur so aktuell wie der Cache:
// Eine Notiz, die gerade erst einen Verweis bekommen hat, kann fehlen; die Grenze ist die des Caches, den Obsidian auch zum Nachziehen nimmt. Die verschobene Datei selbst zählt nicht (ihr Vorabstand ist Sache des Schnappschusses).

import type { App } from "obsidian";
import { linkSourcesTo, type ResolvedLinks } from "../pure/link-sources";
import { strictText } from "../pure/strict-text";
import { notesRewrittenByMove } from "./notes-rewritten-by-move";

/**
 * Die Pfade der Notizen, die auf `path` verweisen (mit `to`: die Obsidian beim Verschieben dorthin neu schriebe) und deren Bytes kein gültiges UTF-8 sind (sortiert). Eine Quelle, die nicht lesbar ist, gilt als nicht prüfbar und steht ebenfalls in der Liste:
 * im Zweifel wird nicht verschoben. Eine Quelle, die es nicht mehr gibt (veralteter Cache), zählt nicht.
 */
export async function nonUtf8Linkers(app: App, path: string, to?: string): Promise<string[]> {
  const resolved = (app.metadataCache as { resolvedLinks?: ResolvedLinks } | undefined)?.resolvedLinks;
  const adapter = app.vault.adapter;
  const bad: string[] = [];
  // Ist der Cache nicht einzeln lesbar, bleibt es bei der vorsichtigen Liste.
  const readable = typeof (app.metadataCache as Partial<App["metadataCache"]> | undefined)?.getFileCache === "function" && typeof (app.vault as Partial<App["vault"]>).getFiles === "function";
  const sources = to === undefined || !readable ? linkSourcesTo(resolved, (target) => target === path, { skip: (s) => s === path }).keys() : notesRewrittenByMove(app, path, to, () => true);
  for (const source of sources) {
    try {
      if (!(await adapter.exists(source))) continue;
      if (strictText(await adapter.readBinary(source)) === null) bad.push(source);
    } catch {
      bad.push(source);
    }
  }
  return bad.sort();
}
