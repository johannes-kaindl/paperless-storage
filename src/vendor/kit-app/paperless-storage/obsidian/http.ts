// vendored from obsidian-kit@0.169.0, src/apps/paperless-storage/obsidian/http.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// PROF-OBS-12: `requestUrl` statt globalem `fetch` (nicht CORS- und nicht mobilsicher).
// Der Transport wird injiziert, nie global gegriffen — dadurch bleibt der Kern testbar.
//
// Die Anfrage laeuft ueber das Kit (`requestWithTimeout`): `throw: false` (der Rohbody bleibt fuer die Diagnose
// erhalten) und eine Frist. Ohne Frist haengt eine Einbettung fuer immer in „Loading document…", wenn der Server
// die Verbindung annimmt und nie antwortet, und die Reihung je Cache-Datei haengt mit ihr.

import { PAPERLESS_BINARY_TIMEOUT_MS, PAPERLESS_TEXT_TIMEOUT_MS, type PaperlessRequestSpec } from "../../../kit/paperless-api";
import { PaperlessHttpError } from "../../../kit/paperless-api";
import { requestWithTimeout, type RequestOk, type RequestWithTimeoutOptions } from "../../../kit-obsidian/request";

export interface Transport {
  text(spec: PaperlessRequestSpec): Promise<string>;
  binary(spec: PaperlessRequestSpec): Promise<ArrayBuffer>;
}


export function obsidianTransport(deps: Pick<RequestWithTimeoutOptions, "request" | "timers"> = {}): Transport {
  async function send(spec: PaperlessRequestSpec, timeoutMs: number): Promise<RequestOk> {
    const res = await requestWithTimeout({ url: spec.url, headers: spec.headers, method: spec.method, body: spec.body && new Uint8Array(spec.body).buffer }, { ...deps, timeoutMs });
    if (res.ok) return res;
    // `PaperlessHttpError` entfernt den Token aus Rohbody und Servermeldung (ein Server oder Proxy kann ihn zurückspiegeln).
    if (res.kind === "http") throw new PaperlessHttpError(res.status, res.text ?? "", spec);
    throw new Error(res.message);
  }
  return {
    async text(spec) {
      // Ein Upload trägt die ganze Datei und braucht die Frist eines Downloads.
      return (await send(spec, spec.body === undefined ? PAPERLESS_TEXT_TIMEOUT_MS : PAPERLESS_BINARY_TIMEOUT_MS)).text;
    },
    async binary(spec) {
      return (await send(spec, PAPERLESS_BINARY_TIMEOUT_MS)).arrayBuffer;
    },
  };
}
