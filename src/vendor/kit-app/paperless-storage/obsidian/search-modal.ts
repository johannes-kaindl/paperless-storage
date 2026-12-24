// vendored from obsidian-kit@0.164.4, src/apps/paperless-storage/obsidian/search-modal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die serverseitige Dokumentsuche (SuggestModal, nicht FuzzySuggestModal: es sucht der Server) als gemeinsame Grundlage von
// „Dokument einfügen“ und „Text als Notiz holen“; was mit dem Treffer geschieht, bestimmt die Unterklasse.

import { Notice, SuggestModal, type App } from "obsidian";
import { searchRequest, parseSearchPage, PAPERLESS_SEARCH_LIMIT, PaperlessHttpError, PaperlessInsecureError, type PaperlessSearchResult } from "../../../kit/paperless-api";
import { paperlessConfig, type PaperlessSettings } from "../core/settings";
import { t } from "../../../kit/i18n";
import type { Transport } from "./http";

export interface SearchModalDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
}

export abstract class DocumentSearchModal extends SuggestModal<PaperlessSearchResult> {
  /** Verhindert Notice-Spam: 401/403 wuerde sonst bei jedem Tastenanschlag erneut melden
   *  (Befund 5, Gesamt-Review Phase 2 — analog zum bereits behobenen title-sync-runner.ts,
   *  Commit 0590d71). */
  private authNoticeShown = false;

  constructor(private readonly search: SearchModalDeps) {
    super(search.app);
    this.setPlaceholder(t("searchPlaceholder"));
  }

  async getSuggestions(query: string): Promise<PaperlessSearchResult[]> {
    if (query.trim() === "") return [];
    const cfg = paperlessConfig(this.search.settings());
    try {
      const text = await this.search.transport.text(searchRequest(cfg, query));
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
}

/** Wählt ein Dokument und reicht es weiter. */
export class PickDocumentModal extends DocumentSearchModal {
  constructor(deps: SearchModalDeps, private readonly picked: (item: PaperlessSearchResult) => void) {
    super(deps);
  }

  onChooseSuggestion(item: PaperlessSearchResult): void {
    this.picked(item);
  }
}
