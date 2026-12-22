// vendored from code-kit@0.131.0, src/ts/pure/paperless-api.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins paperless-storage `core/paperless-api.ts` and `core/errors.ts` (Welle 48, D41). Client for
// Paperless-ngx without a network: it DESCRIBES requests and checks responses, the caller's transport runs them.
// Routes checked against paperless-ngx 3.0.5 (`documents/views.py`: preview, thumb, download, metadata as actions).
// SECURITY: no error made here carries the API token — a bad token is refused without quoting it (a transport would otherwise
// quote the header), parse errors never quote the body (`JSON.parse` would), and `PaperlessHttpError` removes the token a
// server or proxy echoes back. `spec` is mandatory there so no caller can build the error without the redaction.
// LIMITS the module cannot close: Obsidian's `requestUrl` hands the `Authorization` header on to redirect targets, other
// ports and hosts included (measured in 1.15.1); a token shorter than 8 characters is not redacted by `redactKeys`
// (Paperless tokens are 40 hex characters); a token never goes over `http` beyond this machine unless
// `allowInsecureHttp` is set (`PaperlessInsecureError`).
import { errorMessageFromText } from "./error_body";
import { isRecord } from "./is-record";
import { mayCarryCredentials } from "./loopback";
import { redactKeys } from "./redact";

/** Time limit for metadata and search; the transport applies it. */
export const PAPERLESS_TEXT_TIMEOUT_MS = 30_000;
/** Time limit for a document download: large scans over a slow mobile line take minutes. */
export const PAPERLESS_BINARY_TIMEOUT_MS = 300_000;
/** Hits a search dialog shows by default. */
export const PAPERLESS_SEARCH_LIMIT = 20;

export interface PaperlessConfig {
  serverUrl: string;
  apiToken: string;
  /** The user allowed the token to travel unencrypted (`http` in the home network). Default no. */
  allowInsecureHttp?: boolean;
}

export interface PaperlessRequestSpec {
  url: string;
  headers: Record<string, string>;
}

export type PaperlessFileVersion = "archive" | "original";

export interface PaperlessDocumentMeta {
  id: number;
  title: string;
  checksum: string;
  created: string;
}

export interface PaperlessSearchResult {
  id: number;
  title: string;
}

export interface PaperlessSearchPage {
  results: PaperlessSearchResult[];
  /** `count` of the response; `null` when the server names none. */
  matches: number | null;
  /** The server has more hits than `results`. */
  truncated: boolean;
}

const SCHEME = "Token ";

function request(cfg: PaperlessConfig, path: string): PaperlessRequestSpec {
  const token = cfg.apiToken.trim();
  // Visible ASCII only: anything else cannot stand in a header.
  if (!/^[\x21-\x7e]*$/.test(token)) throw new PaperlessTokenError();
  let base = cfg.serverUrl.trim();
  // A loop, not `/\/+$/`: that regex is quadratic on long runs of slashes that do not end the text.
  while (base.endsWith("/")) base = base.slice(0, -1);
  if (token !== "" && !mayCarryCredentials(`${base}${path}`, cfg.allowInsecureHttp)) {
    throw new PaperlessInsecureError();
  }
  return { url: `${base}${path}`, headers: { Authorization: `${SCHEME}${token}` } };
}

/** The request was not built: the token cannot stand in a header (not visible ASCII). Callers test the class, not the text. */
export class PaperlessTokenError extends Error {
  constructor() {
    super("Invalid paperless API token");
    this.name = "PaperlessTokenError";
  }
}

/** The request was not built: the token would travel unencrypted beyond this machine. */
export class PaperlessInsecureError extends Error {
  constructor() {
    super("Refusing to send the paperless token unencrypted");
    this.name = "PaperlessInsecureError";
  }
}

export function documentMetaRequest(cfg: PaperlessConfig, id: number): PaperlessRequestSpec {
  return request(cfg, `/api/documents/${id}/`);
}

export function documentFileRequest(cfg: PaperlessConfig, id: number, version: PaperlessFileVersion): PaperlessRequestSpec {
  return request(cfg, version === "original" ? `/api/documents/${id}/download/?original=true` : `/api/documents/${id}/preview/`);
}

export function searchRequest(cfg: PaperlessConfig, query: string): PaperlessRequestSpec {
  return request(cfg, `/api/documents/?query=${encodeURIComponent(query)}`);
}

function bad(what: string): Error {
  return new Error(`Unexpected paperless response: ${what}`);
}

function parseObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw bad("not JSON");
  }
  if (typeof parsed !== "object" || parsed === null) throw bad("not an object");
  return parsed as Record<string, unknown>;
}

/** Measured against paperless-ngx 3.0.5: no top-level `checksum` any more but a `versions` array, whose root version carries
 *  the checksum of the original file. The top-level field is still read for older instances. */
function checksumOf(obj: Record<string, unknown>): string {
  const versions: unknown[] = Array.isArray(obj["versions"]) ? (obj["versions"] as unknown[]) : [];
  const chosen = versions.find((v) => isRecord(v) && v["is_root"] === true) ?? versions[0];
  if (isRecord(chosen) && typeof chosen["checksum"] === "string") return chosen["checksum"];
  return typeof obj["checksum"] === "string" ? obj["checksum"] : "";
}

export function parseDocumentMeta(text: string): PaperlessDocumentMeta {
  const obj = parseObject(text);
  const id = obj["id"];
  if (typeof id !== "number") throw bad("missing 'id'");
  return {
    id,
    title: typeof obj["title"] === "string" ? obj["title"] : "",
    checksum: checksumOf(obj),
    created: typeof obj["created"] === "string" ? obj["created"] : "",
  };
}

function hitsOf(body: Record<string, unknown>): PaperlessSearchResult[] {
  const results = body["results"];
  if (!Array.isArray(results)) throw bad("missing 'results'");
  return (results as unknown[]).flatMap((r) =>
    isRecord(r) && typeof r["id"] === "number" ? [{ id: r["id"], title: typeof r["title"] === "string" ? r["title"] : "" }] : [],
  );
}

export function parseSearchResults(text: string): PaperlessSearchResult[] {
  return hitsOf(parseObject(text));
}

/** The first `limit` hits of a search response, with the server's total. */
export function parseSearchPage(text: string, limit: number): PaperlessSearchPage {
  const body = parseObject(text);
  const all = hitsOf(body);
  const results = all.slice(0, limit);
  const count = body["count"];
  const matches = typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null;
  const truncated = all.length > results.length || (matches !== null && matches > results.length) || typeof body["next"] === "string";
  return { results, matches, truncated };
}

/** A transport error with status and body (without the body a 401 looks like "server not reachable"). `spec` is the request
 *  that failed: its token is removed from the body and from the server's message. */
export class PaperlessHttpError extends Error {
  readonly body: string;
  /** The server's own message out of the body, or `null`. */
  readonly detail: string | null;

  constructor(readonly status: number, body: string, spec: PaperlessRequestSpec) {
    super(`Paperless HTTP ${status}`);
    this.name = "PaperlessHttpError";
    const token = spec.headers["Authorization"]?.slice(SCHEME.length);
    const detail = errorMessageFromText(body);
    this.body = redactKeys(body, [token]);
    // Redacted after parsing too: an escaped echo only becomes the token once the JSON is read.
    this.detail = detail === null ? null : redactKeys(detail, [token]);
  }
}

export function describePaperlessError(err: PaperlessHttpError): string {
  return err.detail ? `HTTP ${err.status}: ${err.detail}` : `HTTP ${err.status}`;
}
