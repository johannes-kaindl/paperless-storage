// vendored from obsidian-kit@0.164.2, src/apps/paperless-storage/core/cache-policy.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Cache-Dateiname traegt die ID, nicht den Titel: ein Titelwechsel in paperless
// darf den Cache nicht verwaisen lassen.

import { joinVaultPath } from "../../../pure/vault-path";
import type { FileVersion } from "./settings";
import type { DocumentStub } from "./stub";
import type { PaperlessDocumentMeta } from "../../../kit/paperless-api";

export function cachePath(folder: string, id: number, version: FileVersion): string {
  const suffix = version === "original" ? "-original" : "";
  return joinVaultPath(folder, `${id}${suffix}.pdf`);
}

/** Ein Dateiname, den `cachePath` erzeugt: `<id>.pdf` oder `<id>-original.pdf`. Nur solche Dateien leert „Clear document cache“; ein fremdes PDF im Ordner bleibt liegen. */
export const OWN_CACHE_NAME = /^(?:0|[1-9]\d*)(?:-original)?\.pdf$/;

/**
 * `meta === null` bedeutet: Server nicht erreichbar. Dann gilt der Cache, falls vorhanden —
 * offline lesbar zu bleiben ist wichtiger als aktuell zu sein.
 */
export function needsRefresh(
  stub: DocumentStub,
  meta: PaperlessDocumentMeta | null,
  cached: boolean,
): boolean {
  if (!cached) return true;
  if (meta === null) return false;
  if (!stub.checksum || !meta.checksum) return false;
  return stub.checksum !== meta.checksum;
}
