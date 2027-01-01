// vendored from obsidian-kit@0.178.0, src/apps/paperless-storage/obsidian/insert-place.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Wohin "Dokument einfuegen" den Link setzt, festgehalten beim Aufruf des Befehls. Bis zum Einfuegen vergehen
// Dialog, Suche und Anlegen des Stubs; der Editor gilt danach nur, wenn er noch dieselbe Notiz zeigt.

import type { App, Editor, MarkdownFileInfo, MarkdownView, TFile } from "obsidian";
import { insertAtCursor, insertIntoNote } from "../../../kit-obsidian/insert-at-cursor";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";

export interface InsertPlace {
  /** Die Notiz; `null`, wenn der Editor keine Datei nennt. */
  note: TFile | null;
  /** Setzt `text()` an die Schreibmarke. `closed`: Der Editor zeigt die Notiz nicht mehr zum Bearbeiten, nichts geschrieben. `unsaved`: Der Link steht nicht sicher auf der Platte.
   *  Ein Zaun, der das Einfuegen verbietet, wirft (`fenceRefusal`); laedt oder sichert Obsidian die Notiz noch, wirft es mit ihrem Namen (`NoteBusyError`). */
  insert(text: () => string): Promise<"inserted" | "closed" | "unsaved">;
}

/** Ziel in einer Notizansicht. */
export function placeInView(app: App, view: MarkdownView, note: TFile): InsertPlace {
  return {
    note,
    async insert(text) {
      const r = await insertIntoNote(obsidianWritePorts(app), view, note, text, { inline: true });
      if (r.kind === "error") throw r.error;
      if (r.kind === "switched") return "closed";
      return r.persisted ? "inserted" : "unsaved";
    },
  };
}

/** Ziel in einem Editor ohne eigene Notizansicht (Karte auf einer Canvas). Verlaesst man die Karte oder den Reiter, ist sie nicht mehr `activeEditor` (gelesen an Obsidian 1.16.2). */
export function placeInCard(app: App, card: MarkdownFileInfo, editor: Editor): InsertPlace {
  const note = card.file;
  return {
    note,
    insert(text) {
      if (app.workspace.activeEditor !== card || card.file !== note || card.editor !== editor) return Promise.resolve("closed");
      insertAtCursor({ editor }, text(), { inline: true });
      return Promise.resolve("inserted");
    },
  };
}
