// vendored from obsidian-kit@0.169.0, src/apps/paperless-storage/obsidian/insert-place.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Wohin "Dokument einfuegen" den Link setzt, festgehalten beim Aufruf des Befehls. Bis zum Einfuegen vergehen
// Dialog, Suche und Anlegen des Stubs; der Editor gilt danach nur, wenn er noch dieselbe Notiz zeigt.

import type { App, Editor, MarkdownFileInfo, MarkdownView, TFile } from "obsidian";
import { noteSettled } from "../../../kit-obsidian/note-settled";

export interface InsertPlace {
  /** Die Notiz; `null`, wenn der Editor keine Datei nennt. */
  note: TFile | null;
  /** Der Editor, solange er diese Notiz zum Bearbeiten zeigt, sonst `null`. Danach ohne weiteres `await` schreiben. */
  editor(): Promise<Editor | null>;
}

/** Ziel in einer Notizansicht. */
export function placeInView(app: App, view: MarkdownView, note: TFile): InsertPlace {
  return { note, editor: async () => ((await noteSettled(app, view, note)) && view.file === note && view.getMode() === "source" ? view.editor : null) };
}

/** Ziel in einem Editor ohne eigene Notizansicht (Karte auf einer Canvas). Verlaesst man die Karte oder den Reiter, ist sie nicht mehr `activeEditor` (gelesen an Obsidian 1.16.2). */
export function placeInCard(app: App, card: MarkdownFileInfo, editor: Editor): InsertPlace {
  const note = card.file;
  return { note, editor: () => Promise.resolve(app.workspace.activeEditor === card && card.file === note && card.editor === editor ? editor : null) };
}
