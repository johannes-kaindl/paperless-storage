// vendored from obsidian-kit@0.178.0, src/obsidian/notes-rewritten-by-move.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Herkunft: obsidian-kit (Welle 50). Träger: `apps/vault-crews/obsidian/vault-port` (`note.move`): Eine für Crews gesperrte Datei darf auch auf dem Umweg über Obsidians Nachzug nicht geändert werden.
// Vorher entschied `metadataCache.resolvedLinks`: Es hielt Notizen wegen eines `[[a]]` fest, das Obsidian stehen lässt, und übersah ein `[[a]]`, das auf eine gleichnamige andere Datei zeigt.
//
// Grenze: gelesen wird Obsidians Cache. Ein Verweis, der gerade erst geschrieben wurde, kann fehlen; `renameFile` wartet auf den Cache und sähe ihn.

import type { App } from "obsidian";
import { linkChangesOnMove, plannedMove, type LinkFormat, type LinkReference } from "../pure/link-after-move";
import type { ResolvedLinks } from "../pure/link-sources";
import { baseName } from "../kit/rel-path";

/** `Vault#getConfig` steht nicht in der dokumentierten API (siehe `link-update-setting`): nicht lesbar oder unbekannt heißt `null`. */
function linkFormat(app: App): LinkFormat {
  try {
    const value = (app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("newLinkFormat");
    return value === "shortest" || value === "relative" || value === "absolute" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Die Dateien aus `among`, die Obsidian neu schriebe, wenn `from` nach `to` verschoben wird (sortiert, ohne `from` selbst). Setzt voraus, dass Obsidian Links nachzieht (`linksFollowMoves`).
 * Eine Datei, deren Verweise der Cache nicht einzeln kennt (Canvas, noch nicht gelesen), zählt, sobald sie laut `resolvedLinks` auf eine Datei mit dem alten oder neuen Namen zeigt.
 */
export function notesRewrittenByMove(app: App, from: string, to: string, among: (path: string) => boolean): string[] {
  const paths = app.vault.getFiles().map((f) => f.path);
  const move = plannedMove(from, to, paths, linkFormat(app));
  const names = new Set([from, to].map((p) => baseName(p).toLowerCase()));
  const resolved = (app.metadataCache as { resolvedLinks?: ResolvedLinks }).resolvedLinks ?? {};
  return paths.filter((path) => {
    if (path === from || !among(path)) return false;
    const file = app.vault.getFileByPath(path);
    const cache = file === null || file.extension !== "md" ? null : app.metadataCache.getFileCache(file);
    if (cache === null) return Object.keys(resolved[path] ?? {}).some((target) => names.has(baseName(target).toLowerCase()));
    const refs: LinkReference[] = [...(cache.links ?? []), ...(cache.embeds ?? []), ...(cache.frontmatterLinks ?? [])];
    return refs.some((ref) => linkChangesOnMove(ref, path, move));
  }).sort();
}
