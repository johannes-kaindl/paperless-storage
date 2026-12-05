// vendored from obsidian-kit@0.131.0, src/apps/paperless-storage/core/errors.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Transportfehler tragen Status UND Rohbody. Wer den Body verwirft, zwingt die
// Anzeigeschicht zum Raten — ein 401 sah in vault-rag dadurch aus wie „Server nicht
// erreichbar" und war nicht diagnostizierbar.
//
// Die Kaskade ueber error.message/error/message/detail lag hier bis 0.27.0 als eigene
// `extractErrorMessage`; sie kommt jetzt aus dem Kit (code-kit `pure/error_body`).
// PaperlessHttpError und describeHttpError bleiben lokal — das Kit-Modul nimmt sie
// ausdruecklich NICHT mit (Kopf von `error_body`).

import { errorMessageFromText } from "../../../kit/error_body";

export class PaperlessHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Paperless HTTP ${status}`);
    this.name = "PaperlessHttpError";
  }
}

export function describeHttpError(err: PaperlessHttpError): string {
  const detail = errorMessageFromText(err.body);
  return detail ? `HTTP ${err.status}: ${detail}` : `HTTP ${err.status}`;
}
