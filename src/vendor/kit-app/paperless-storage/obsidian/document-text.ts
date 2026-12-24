// vendored from obsidian-kit@0.164.4, src/apps/paperless-storage/obsidian/document-text.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Was „Text als Notiz holen“ vom Server liest. Der API-Zugang in code-kit kennt nur Metadaten, Datei und Suche; Text und
// Namen kommen hier dazu, mit denselben Köpfen und derselben http-Sperre (abgeleitet aus `documentMetaRequest`).

import { documentMetaRequest, PaperlessHttpError, type PaperlessConfig, type PaperlessRequestSpec } from "../../../kit/paperless-api";
import { isRecord } from "../../../kit/is-record";
import type { DocumentDetail, DocumentNames } from "../core/text-note";
import type { Transport } from "./http";

/** Die Adresse der Instanz, wie der Anfragen-Bauer sie bildet, und seine Köpfe. */
function apiRequest(cfg: PaperlessConfig, id: number, path: string): PaperlessRequestSpec {
  const meta = documentMetaRequest(cfg, id);
  return { url: meta.url.slice(0, -`/api/documents/${id}/`.length) + path, headers: meta.headers };
}

function json(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    // Der Fehler von `JSON.parse` zitiert den Körper; den gibt diese Meldung nicht weiter.
    throw new Error("Unexpected paperless response: not JSON");
  }
  if (!isRecord(parsed)) throw new Error("Unexpected paperless response: not an object");
  return parsed;
}

const numberOrNull = (v: unknown): number | null => (typeof v === "number" ? v : null);

export async function fetchDocumentDetail(transport: Transport, cfg: PaperlessConfig, id: number): Promise<DocumentDetail> {
  const obj = json(await transport.text(documentMetaRequest(cfg, id)));
  if (typeof obj["id"] !== "number" || typeof obj["content"] !== "string") throw new Error("Unexpected paperless response: missing 'id' or 'content'");
  const date = typeof obj["created"] === "string" ? obj["created"].slice(0, 10) : "";
  return {
    id: obj["id"],
    title: typeof obj["title"] === "string" ? obj["title"] : "",
    content: obj["content"],
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    correspondent: numberOrNull(obj["correspondent"]),
    documentType: numberOrNull(obj["document_type"]),
    tags: Array.isArray(obj["tags"]) ? (obj["tags"] as unknown[]).filter((v): v is number => typeof v === "number") : [],
  };
}

/** Die lesbaren Namen zu `ids`, in deren Reihenfolge; `undefined` bei 403/404. Paperless lässt Unsichtbares (fremder
 *  Eigentümer) ohne Fehler aus der Antwort weg (gemessen 3.5.1), die Liste ist dann kürzer als `ids`. */
async function namesOf(transport: Transport, cfg: PaperlessConfig, id: number, route: string, ids: readonly number[]): Promise<string[] | undefined> {
  if (ids.length === 0) return [];
  let body: Record<string, unknown>;
  try {
    body = json(await transport.text(apiRequest(cfg, id, `/api/${route}/?id__in=${ids.join(",")}&page_size=${ids.length}`)));
  } catch (e) {
    if (e instanceof PaperlessHttpError && (e.status === 403 || e.status === 404)) return undefined;
    throw e;
  }
  const found = new Map<number, string>();
  for (const r of Array.isArray(body["results"]) ? (body["results"] as unknown[]) : []) {
    if (isRecord(r) && typeof r["id"] === "number" && typeof r["name"] === "string") found.set(r["id"], r["name"]);
  }
  return ids.flatMap((i) => found.get(i) ?? []);
}

/** Die Namen, soweit das Konto sie lesen darf. Ein 403 verhindert den Text nie; andere Fehler werfen. */
export async function fetchDocumentNames(transport: Transport, cfg: PaperlessConfig, detail: DocumentDetail): Promise<{ names: DocumentNames; unreadable: boolean }> {
  const one = async (route: string, ref: number | null): Promise<string | null | undefined> => {
    if (ref === null) return null;
    const found = await namesOf(transport, cfg, detail.id, route, [ref]);
    return found?.[0];
  };
  const tags = await namesOf(transport, cfg, detail.id, "tags", detail.tags);
  const names: DocumentNames = {
    correspondent: await one("correspondents", detail.correspondent),
    documentType: await one("document_types", detail.documentType),
    tags: tags?.length === 0 && detail.tags.length > 0 ? undefined : tags,
    tagsPartial: tags !== undefined && tags.length < detail.tags.length,
  };
  return { names, unreadable: names.correspondent === undefined || names.documentType === undefined || names.tags === undefined || names.tagsPartial === true };
}
