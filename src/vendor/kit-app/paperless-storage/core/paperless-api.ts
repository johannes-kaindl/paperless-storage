// vendored from obsidian-kit@0.124.0, src/apps/paperless-storage/core/paperless-api.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Beschreibt Requests, fuehrt sie nicht aus — dadurch bleibt das Modul rein und in Node
// testbar (PROF-OBS-03/04). Das Ausfuehren uebernimmt der injizierte Transport.
//
// Routen gegen paperless-ngx 3.0.5 verifiziert (documents/views.py: preview, thumb,
// download, metadata als Actions am DocumentViewSet).

import type { FileVersion } from "./settings";
import { isPlainObject } from "../../../kit/settings_schema";

/** Frist fuer Metadaten und Suche (der Transport setzt sie, die Befehlsbeschreibungen nennen sie). */
export const TEXT_TIMEOUT_MS = 30_000;

export interface ApiConfig {
  serverUrl: string;
  apiToken: string;
}

export interface RequestSpec {
  url: string;
  headers: Record<string, string>;
}

export interface DocumentMeta {
  id: number;
  title: string;
  checksum: string;
  created: string;
}

function base(cfg: ApiConfig): string {
  return cfg.serverUrl.trim().replace(/\/+$/, "");
}

function headers(cfg: ApiConfig): Record<string, string> {
  return { Authorization: `Token ${cfg.apiToken}` };
}

export function documentMetaRequest(cfg: ApiConfig, id: number): RequestSpec {
  return { url: `${base(cfg)}/api/documents/${id}/`, headers: headers(cfg) };
}

export function documentFileRequest(
  cfg: ApiConfig,
  id: number,
  version: FileVersion,
): RequestSpec {
  const path =
    version === "original"
      ? `/api/documents/${id}/download/?original=true`
      : `/api/documents/${id}/preview/`;
  return { url: `${base(cfg)}${path}`, headers: headers(cfg) };
}

export function searchRequest(cfg: ApiConfig, query: string): RequestSpec {
  return {
    url: `${base(cfg)}/api/documents/?query=${encodeURIComponent(query)}`,
    headers: headers(cfg),
  };
}

/**
 * Gemessen gegen paperless-ngx 3.0.5 (2026-08-06): der Response traegt KEIN
 * Top-Level-`checksum` mehr, sondern ein `versions`-Array (Dokument-Reprozessierung).
 * Die Root-Version traegt die Pruefsumme der urspruenglichen Datei. Ein Top-Level-Feld
 * wird als Fallback weiter gelesen, falls eine aeltere Instanz es doch liefert.
 */
function extractChecksum(obj: Record<string, unknown>): string {
  const raw = obj["versions"];
  if (Array.isArray(raw)) {
    // `Array.isArray` narrows to `any[]` regardless of the source type — re-widen to
    // `unknown[]` so the eslint unsafe-any rules keep checking the element accesses below.
    const versions: unknown[] = raw as unknown[];
    const isVersion = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null;
    const root = versions.find((v): v is Record<string, unknown> => isVersion(v) && v["is_root"] === true);
    const chosen = root ?? (isVersion(versions[0]) ? versions[0] : undefined);
    if (chosen && typeof chosen["checksum"] === "string") return chosen["checksum"];
  }
  return typeof obj["checksum"] === "string" ? obj["checksum"] : "";
}

export function parseDocumentMeta(text: string): DocumentMeta {
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Unexpected paperless response: not an object");
  }
  const obj = parsed as Record<string, unknown>;
  const id = obj["id"];
  if (typeof id !== "number") {
    throw new Error("Unexpected paperless response: missing 'id'");
  }
  return {
    id,
    title: typeof obj["title"] === "string" ? obj["title"] : "",
    checksum: extractChecksum(obj),
    created: typeof obj["created"] === "string" ? obj["created"] : "",
  };
}

export interface DocumentSearchResult {
  id: number;
  title: string;
}

/** So viele Treffer zeigt der Suchdialog; mehr gibt auch die Suche am CLI nicht her (nur die erste Seite des Servers). */
export const SEARCH_LIMIT = 20;

export interface SearchPage {
  results: DocumentSearchResult[];
  /** `count` der Antwort, so viele Dokumente passen insgesamt; `null`, wenn der Server keine Zahl nennt. */
  matches: number | null;
  /** Der Server hat mehr Treffer als `results`. */
  truncated: boolean;
}

/** Die ersten `limit` Treffer einer Suchantwort, mit der Gesamtzahl des Servers. Wirft wie `parseSearchResults`. */
export function parseSearchPage(text: string, limit: number): SearchPage {
  const all = parseSearchResults(text);
  const results = all.slice(0, limit);
  const body = JSON.parse(text) as Record<string, unknown>;
  const count = body["count"];
  const matches = typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null;
  const truncated = all.length > results.length || (matches !== null && matches > results.length) || typeof body["next"] === "string";
  return { results, matches, truncated };
}

export function parseSearchResults(text: string): DocumentSearchResult[] {
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Unexpected paperless response: not an object");
  }
  const results = (parsed as Record<string, unknown>)["results"];
  if (!Array.isArray(results)) {
    throw new Error("Unexpected paperless response: missing 'results'");
  }
  return (results as unknown[])
    .filter(isPlainObject)
    .map((r) => ({
      id: typeof r["id"] === "number" ? r["id"] : null,
      title: typeof r["title"] === "string" ? r["title"] : "",
    }))
    .filter((r): r is DocumentSearchResult => r.id !== null);
}
