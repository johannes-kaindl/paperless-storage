// vendored from obsidian-kit@0.117.1, src/apps/paperless-storage/obsidian/http.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// PROF-OBS-12: `requestUrl` statt globalem `fetch` (nicht CORS- und nicht mobilsicher).
// Der Transport wird injiziert, nie global gegriffen — dadurch bleibt der Kern testbar.
//
// Die Anfrage laeuft ueber das Kit (`requestWithTimeout`): `throw: false` (der Rohbody bleibt fuer die Diagnose
// erhalten) und eine Frist. Ohne Frist haengt eine Einbettung fuer immer in „Loading document…", wenn der Server
// die Verbindung annimmt und nie antwortet, und die Reihung je Cache-Datei haengt mit ihr.

import type { RequestSpec } from "../core/paperless-api";
import { PaperlessHttpError } from "../core/errors";
import { requestWithTimeout, type RequestOk, type RequestWithTimeoutOptions } from "../../../kit-obsidian/request";

export interface Transport {
  text(spec: RequestSpec): Promise<string>;
  binary(spec: RequestSpec): Promise<ArrayBuffer>;
}

/** Frist fuer Metadaten und Suche. */
export const TEXT_TIMEOUT_MS = 30_000;
/** Frist fuer den Download eines Dokuments: grosse Scans ueber eine langsame Mobilverbindung brauchen Minuten. */
export const BINARY_TIMEOUT_MS = 300_000;

export function obsidianTransport(deps: Pick<RequestWithTimeoutOptions, "request" | "timers"> = {}): Transport {
  async function send(spec: RequestSpec, timeoutMs: number): Promise<RequestOk> {
    const res = await requestWithTimeout({ url: spec.url, headers: spec.headers }, { ...deps, timeoutMs });
    if (res.ok) return res;
    if (res.kind === "http") throw new PaperlessHttpError(res.status, res.text ?? "");
    throw new Error(res.message);
  }
  return {
    async text(spec) {
      return (await send(spec, TEXT_TIMEOUT_MS)).text;
    },
    async binary(spec) {
      return (await send(spec, BINARY_TIMEOUT_MS)).arrayBuffer;
    },
  };
}
