// vendored from obsidian-kit@0.171.0, src/apps/paperless-storage/obsidian/insert-modal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl "Insert document": durchsucht paperless serverseitig (SuggestModal, siehe
// Begruendung im Plan gegen die dort zunaechst genannte FuzzySuggestModal), legt bei
// Bedarf einen Stub an (oder findet den vorhandenen fuer dieselbe id wieder) und fuegt
// ![[…]] an der Cursorposition ein. Zwischen Wahl und Einfuegen liegt das Suchen und Anlegen des
// Stubs (viele Dateien, langsame Platte); steht am Ziel inzwischen etwas anderes, wird nichts eingefuegt
// und die Meldung nennt den Stub.

import { Notice, type TFile } from "obsidian";
import { planStub } from "./stub-plan";
import type { PaperlessSearchResult } from "../../../kit/paperless-api";
import { getLang, t } from "../../../kit/i18n";
import { fenceRefusal, insertAtCursor, INSERT_STRINGS_DE, INSERT_STRINGS_EN } from "../../../kit-obsidian/insert-at-cursor";
import { createExclusive } from "../../../kit-obsidian/path-reservation";
import type { InsertPlace } from "./insert-place";
import { DocumentSearchModal, type SearchModalDeps } from "./search-modal";

export interface InsertModalDeps extends SearchModalDeps {
  /** Pfad der Notiz, in die eingefuegt wird — fuer den kollisionsfreien Stub-Ordner und
   *  fuer app.metadataCache.fileToLinktext(). */
  sourcePath: string;
}

export class InsertDocumentModal extends DocumentSearchModal {
  constructor(
    private readonly deps: InsertModalDeps,
    private readonly place: InsertPlace,
  ) {
    super(deps);
  }

  onChooseSuggestion(item: PaperlessSearchResult): void {
    void this.insert(item);
  }

  private async insert(item: PaperlessSearchResult): Promise<void> {
    try {
      const file = await this.resolveStubFile(item);
      const editor = await this.place.editor();
      const { note } = this.place;
      if (editor === null) {
        new Notice(`Paperless storage: ${t("insertNotOpen", file.path, note?.basename ?? this.deps.sourcePath)}`);
        return;
      }
      const linktext = this.deps.app.metadataCache.fileToLinktext(file, note?.path ?? this.deps.sourcePath);
      try {
        insertAtCursor({ editor }, `![[${linktext}]]`, { inline: true });
      } catch (e) {
        const refusal = fenceRefusal(e, getLang() === "de" ? INSERT_STRINGS_DE : INSERT_STRINGS_EN);
        if (refusal === null) throw e;
        new Notice(`Paperless storage: ${refusal} ${t("insertStubKept", file.path)}`);
      }
    } catch (e) {
      new Notice(`Paperless storage: ${t("insertFailed", String(e))}`);
    }
  }

  private async resolveStubFile(item: PaperlessSearchResult): Promise<TFile> {
    const plan = await planStub(this.deps.app, item, this.deps.sourcePath, t("documentFallback", item.id));
    if (plan.kind === "existing") return plan.file;
    // `createExclusive`: zwei gleichzeitige Aufrufe planen denselben Pfad, `vault.create` ueberschriebe still.
    const file = await createExclusive(this.deps.app, plan.path, plan.content);
    if (!file) throw new Error(`Stub already exists: ${plan.path}`);
    return file;
  }
}
