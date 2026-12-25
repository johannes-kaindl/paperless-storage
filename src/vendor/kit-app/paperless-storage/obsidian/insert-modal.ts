// vendored from obsidian-kit@0.168.0, src/apps/paperless-storage/obsidian/insert-modal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl "Insert document": durchsucht paperless serverseitig (SuggestModal, siehe
// Begruendung im Plan gegen die dort zunaechst genannte FuzzySuggestModal), legt bei
// Bedarf einen Stub an (oder findet den vorhandenen fuer dieselbe id wieder) und fuegt
// ![[…]] an der Cursorposition ein.

import { Notice, TFile, type Editor } from "obsidian";
import { planStub } from "./stub-plan";
import type { PaperlessSearchResult } from "../../../kit/paperless-api";
import { t } from "../../../kit/i18n";
import { createExclusive } from "../../../kit-obsidian/path-reservation";
import { DocumentSearchModal, type SearchModalDeps } from "./search-modal";

export interface InsertModalDeps extends SearchModalDeps {
  /** Pfad der Notiz, in die eingefuegt wird — fuer den kollisionsfreien Stub-Ordner und
   *  fuer app.metadataCache.fileToLinktext(). */
  sourcePath: string;
}

export class InsertDocumentModal extends DocumentSearchModal {
  constructor(
    private readonly deps: InsertModalDeps,
    private readonly editor: Editor,
  ) {
    super(deps);
  }

  onChooseSuggestion(item: PaperlessSearchResult): void {
    void this.insert(item);
  }

  private async insert(item: PaperlessSearchResult): Promise<void> {
    try {
      const file = await this.resolveStubFile(item);
      const linktext = this.deps.app.metadataCache.fileToLinktext(file, this.deps.sourcePath);
      this.editor.replaceSelection(`![[${linktext}]]`);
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
