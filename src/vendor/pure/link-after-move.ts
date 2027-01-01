// vendored from obsidian-kit@0.178.0, src/pure/link-after-move.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Herkunft: obsidian-kit (Welle 50, vault-crews). Gelesen im Bundle von Obsidian 1.16.2 (`runAsyncLinkUpdate`, `ZMe`, `getLinkpathDest`, `fileToLinktext`), nicht in der laufenden App gemessen.
//
// ## Wofür
//
// Beim Verschieben schreibt Obsidian nicht jede Notiz neu, die auf die Datei zeigt. `[[a]]` bleibt stehen, solange der Name eindeutig ist; dafür kann ein `[[a]]`, das auf eine ANDERE
// Datei gleichen Namens zeigt, umgeschrieben werden. `metadataCache.resolvedLinks` beantwortet beides nicht: es nennt je Verweis nur das erste Ziel. Hier steht die Rechnung selbst:
// Ein Verweis wird neu geschrieben, wenn sich die Liste der Dateien ändert, auf die sein Text passt, UND der Text, den Obsidian dann schriebe, ein anderer ist als der jetzige.
//
// Im Zweifel heißt die Antwort „wird umgeschrieben“: bei unbekanntem Linkformat, und wenn zwei gleich lange Pfade um den ersten Platz streiten (deren Reihenfolge kennt nur Obsidian).
//
// Pure: kein I/O.

import { baseName } from "../kit/rel-path";
import { vaultDirname } from "./vault-path";

/** Obsidians Einstellung „Neues Linkformat“ (`newLinkFormat`). `null`: nicht lesbar. */
export type LinkFormat = "shortest" | "relative" | "absolute" | null;

/** Die Dateien des Vaults nach ihrem Namen in Kleinschreibung. */
export type FilesByName = ReadonlyMap<string, readonly string[]>;

export function filesByName(paths: Iterable<string>): FilesByName {
  const out = new Map<string, string[]>();
  for (const path of paths) {
    const name = baseName(path).toLowerCase();
    const known = out.get(name);
    if (known === undefined) out.set(name, [path]); else known.push(path);
  }
  return out;
}

const withoutSubpath = (link: string): string => { const at = link.indexOf("#"); return at === -1 ? link : link.slice(0, at); };

/** Alle Dateien, auf die der Verweistext `link` (ohne `#…`) in der Notiz `source` passt, die erste gewinnt: erst die im Ordner der Notiz, dann die übrigen, je die kürzesten Pfade zuerst. Wie `metadataCache.getLinkpathDest`. */
export function linkTargets(link: string, source: string, files: FilesByName): string[] {
  if (link === "") return [source];
  let wanted = link.toLowerCase();
  let hits = baseName(wanted).includes(".") ? files.get(baseName(wanted)) : undefined;
  if (hits === undefined) { wanted = `${wanted}.md`; hits = files.get(baseName(wanted)); }
  if (hits === undefined) return [];
  if (baseName(wanted) === wanted && hits.length === 1) return [...hits];
  let dir = vaultDirname(source).toLowerCase();
  if (wanted.startsWith("./") || wanted.startsWith("../")) {
    if (wanted.startsWith("./../")) wanted = wanted.slice(2);
    if (wanted.startsWith("./")) wanted = wanted.slice(2);
    else while (wanted.startsWith("../")) { wanted = wanted.slice(3); dir = vaultDirname(dir); }
    if (dir !== "") { dir += "/"; wanted = dir + wanted; }
    const exact = hits.find((p) => p.toLowerCase() === wanted);
    if (exact !== undefined) return [exact];
  }
  if (wanted.startsWith("/")) wanted = wanted.slice(1);
  const exact = hits.find((p) => p.toLowerCase() === wanted);
  if (exact !== undefined) return [exact];
  if (link.startsWith("/")) return [];
  const near: string[] = [];
  const far: string[] = [];
  for (const p of hits) if (p.toLowerCase().endsWith(wanted)) (p.toLowerCase().startsWith(dir) ? near : far).push(p);
  const byLength = (a: string, b: string): number => a.length - b.length;
  return [...near.sort(byLength), ...far.sort(byLength)];
}

/** Der Verweistext, den Obsidian in `source` für `target` schriebe. */
function linktextFor(target: string, source: string, files: FilesByName, format: Exclude<LinkFormat, null>, wiki: boolean): string {
  const plain = (p: string): string => (wiki ? p.replace(/\.md$/i, "") : p);
  const full = plain(target);
  if (format === "absolute") return full;
  if (format === "relative") {
    let up = "";
    let dir = vaultDirname(source);
    while (dir !== "" && !full.startsWith(`${dir}/`)) { up += "../"; dir = vaultDirname(dir); }
    return up + (dir === "" ? full : full.slice(dir.length + 1));
  }
  const short = plain(baseName(target));
  const hits = linkTargets(withoutSubpath(short), source, files);
  return hits.length === 1 && hits[0] === target ? short : full;
}

export interface LinkReference {
  /** Das Ziel, wie es im Text steht, samt `#…`, ohne Anzeigetext (`link` eines Eintrags aus `getFileCache`). */
  link: string;
  /** Der ganze Verweis (`original`): entscheidet, ob ein Wikilink (ohne `.md`) oder ein Markdown-Link geschrieben würde. */
  original: string;
}

/** Der Vault vor und nach einem Zug; einmal je Zug bauen, dann für jeden Verweis fragen. */
export interface PlannedMove { from: string; to: string; before: FilesByName; after: FilesByName; format: LinkFormat }

export function plannedMove(from: string, to: string, paths: Iterable<string>, format: LinkFormat): PlannedMove {
  const all = [...paths];
  return { from, to, before: filesByName(all), after: filesByName(all.map((p) => (p === from ? to : p))), format };
}

/** Schreibt Obsidian den Verweis `ref` in der Notiz `source` um, wenn der Zug geschieht? `source` ist nicht die verschobene Notiz selbst. */
export function linkChangesOnMove(ref: LinkReference, source: string, move: PlannedMove): boolean {
  const target = withoutSubpath(ref.link);
  if (target === "") return false;
  const before = linkTargets(target, source, move.before);
  const [first] = before;
  if (first === undefined) return false;   // unaufgelöst: Obsidian fasst ihn nicht an, auch wenn er danach passt
  // Zwischen vorher und nachher wechselt nur diese eine Datei ihren Platz: Ohne sie in einer der Listen bleiben beide gleich.
  if (!before.includes(move.from) && !linkTargets(target, source, move.after).includes(move.to)) return false;
  const format = move.format;
  if (format === null) return true;
  const sub = ref.link.slice(target.length);
  const wiki = /^!?\[\[/.test(ref.original);
  return before.filter((p) => p.length === first.length).some((p) => linktextFor(p === move.from ? move.to : p, source, move.after, format, wiki) + sub !== ref.link);
}
