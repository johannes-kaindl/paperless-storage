// vendored from obsidian-kit@0.169.0, src/obsidian/note-settled.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Steht die Notiz noch fertig geladen in ihrer Ansicht? Wer nach einem `await` (Anhang geschrieben, Anfrage beantwortet) in den Editor schreibt, fragt das zuerst.
// Gelesen an Obsidian 1.16.2: Beim Wechsel sichert die Ansicht erst die alte Notiz und leert dann den Editor, und bis dahin nennt `view.file` noch die alte. Wer in dieser Zeit einfügt, verliert den Text
// ohne Meldung, und Obsidian reicht den geleerten oder fremden Editorinhalt an andere Ansichten der neuen Notiz weiter, die ihn sichern. `view.file` und `getMode()` allein genügen deshalb nicht.
// Herkunft: local-image-generator (Welle 50, Review-Urteil 51, bild-1 und bild-7).

import type { App, MarkdownView, TFile } from "obsidian";

const ROUNDS = 20;

/**
 * Wartet, bis in `view` nichts mehr geladen oder gesichert wird, und sagt, ob dort `file` steht. `false` auch, wenn die Notiz nicht lesbar ist oder die Ansicht nicht zur Ruhe kommt.
 * Danach `view.file` und `getMode()` prüfen und OHNE weiteres `await` schreiben.
 *
 * Eine Runde ist ein `vault.read`: Der Vault arbeitet der Reihe nach, was vorher begann, ist danach fertig. Was erst während der Runde begann, zeigt sich an `data` (geladen, geleert) oder an `saving`
 * (Sichern vor dem Wechsel). `saving` steht nicht in Obsidians Typen; fehlt es einmal, zählt nur ein Text, der schon auf der Platte steht.
 */
export async function noteSettled(app: App, view: MarkdownView, file: TFile): Promise<boolean> {
  for (let i = 0; i < ROUNDS && view.file === file; i++) {
    const before = view.data;
    const { path } = file;
    let saved: string;
    // Umbenannt, während das Lesen wartete: Unter dem alten Pfad liegt nichts mehr, die Notiz ist aber dieselbe.
    try { saved = await app.vault.read(file); } catch { if (file.path !== path) continue; return false; }
    const { saving } = view as { saving?: unknown };
    if (view.file === file && view.data === before && (saving === false || (saving === undefined && before === saved))) return true;
  }
  return false;
}
