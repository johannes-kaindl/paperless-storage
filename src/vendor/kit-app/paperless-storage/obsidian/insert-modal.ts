// vendored from obsidian-kit@0.160.0, src/apps/paperless-storage/obsidian/insert-modal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl "Insert document": durchsucht paperless serverseitig (SuggestModal, siehe
// Begruendung im Plan gegen die dort zunaechst genannte FuzzySuggestModal), legt bei
// Bedarf einen Stub an (oder findet den vorhandenen fuer dieselbe id wieder) und fuegt
// ![[…]] an der Cursorposition ein.

import { Notice, SuggestModal, TFile, type App, type Editor } from "obsidian";
import { planStub } from "./stub-plan";
import { searchRequest, parseSearchPage, PAPERLESS_SEARCH_LIMIT, type PaperlessSearchResult } from "../../../kit/paperless-api";
import type { PaperlessSettings } from "../core/settings";
import { PaperlessHttpError } from "../../../kit/paperless-api";
import { t } from "../../../kit/i18n";
import type { Transport } from "./http";
import { paperlessConfig } from "../core/settings";
import { PaperlessInsecureError } from "../../../kit/paperless-api";
import { createExclusive } from "../../../kit-obsidian/path-reservation";

export interface InsertModalDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
  /** Pfad der Notiz, in die eingefuegt wird — fuer den kollisionsfreien Stub-Ordner und
   *  fuer app.metadataCache.fileToLinktext(). */
  sourcePath: string;
}

export class InsertDocumentModal extends SuggestModal<PaperlessSearchResult> {
  /** Verhindert Notice-Spam: 401/403 wuerde sonst bei jedem Tastenanschlag erneut melden
   *  (Befund 5, Gesamt-Review Phase 2 — analog zum bereits behobenen title-sync-runner.ts,
   *  Commit 0590d71). */
  private authNoticeShown = false;

  constructor(
    private readonly deps: InsertModalDeps,
    private readonly editor: Editor,
  ) {
    super(deps.app);
    this.setPlaceholder(t("searchPlaceholder"));
  }

  async getSuggestions(query: string): Promise<PaperlessSearchResult[]> {
    if (query.trim() === "") return [];
    const settings = this.deps.settings();
    const cfg = paperlessConfig(settings);
    try {
      const text = await this.deps.transport.text(searchRequest(cfg, query));
      return parseSearchPage(text, PAPERLESS_SEARCH_LIMIT).results;
    } catch (e) {
      // Ein abgelehnter Token sah bislang identisch aus wie "keine Treffer" — das macht
      // ihn fuer den Nutzer unsichtbar. Andere Fehler (Netz, 404 etc.) bleiben still, wie
      // bisher: eine leere Trefferliste ist fuer sie eine plausible Reaktion.
      if (e instanceof PaperlessHttpError && (e.status === 401 || e.status === 403) && !this.authNoticeShown) {
        this.authNoticeShown = true;
        new Notice(t("invalidToken"));
      }
      if (e instanceof PaperlessInsecureError && !this.authNoticeShown) {
        this.authNoticeShown = true;
        new Notice(t("insecureHttp"));
      }
      return [];
    }
  }

  renderSuggestion(item: PaperlessSearchResult, el: HTMLElement): void {
    el.createDiv({ text: item.title === "" ? t("documentFallback", item.id) : item.title });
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
