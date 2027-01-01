// vendored from obsidian-kit@0.178.0, src/apps/paperless-storage/obsidian/offload-links.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „Nach paperless auslagern“: welche Dateien die PDF noch nennen und wie Verweise auf die `.paperless`-Datei umgeschrieben werden.
// Umgeschrieben wird nur, was der Cache als Link oder Einbettung einer Notiz mit Zeile und Spalte nennt und was dort noch genauso steht.
// Ob danach noch etwas auf die PDF zeigt, entscheiden Index und heutiger Text zusammen: eine Quelle aus dem Index, deren Verweis nicht
// umgeschrieben wurde, und jede Notiz, Canvas- oder Base-Datei, die den Dateinamen nennt, hält das Original. Der Index kennt weder alle
// Canvas-Texte noch Referenz-Links und hinkt nach; der Text kennt nicht jede Schreibweise, die Obsidian auflöst.

import { TFile, getLinkpath, type App } from "obsidian";
import { withMovedNames } from "../../../pure/link-retarget";
import { readCurrentText } from "../../../kit-obsidian/file-snapshot";
import { replaceNoteGuarded } from "../../../kit-obsidian/guarded-write";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import { linkSourcesTo, type ResolvedLinks } from "../../../pure/link-sources";
import { plainNoteText } from "../../../pure/note-edit";
import { PLUGIN_ID } from "../core/settings";

const TEXT_EXTENSIONS = new Set(["md", "canvas", "base"]);

function decodeSafely(text: string): string {
  try { return decodeURIComponent(text); } catch { return text; }
}

const fold = (text: string): string => text.replace(/\u00a0/g, " ").normalize("NFC").toLowerCase();

/** JSON- und YAML-Escapes (`\u00fc`, `\xFC`) und Backslash vor Satzzeichen zurückgenommen. */
function unescaped(text: string): string {
  return text
    .replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (_m, u: string | undefined, x: string | undefined) => String.fromCharCode(parseInt(u ?? x ?? "0", 16)))
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/&amp;/gi, "&");
}

/** Steht der Dateiname im Text: wörtlich, prozent-kodiert oder mit Escapes? Lieber zu oft als zu selten: ein Treffer hält nur das Original. */
function mentions(text: string, name: string): boolean {
  const wanted = fold(name);
  const percent = (t: string): string => t.replace(/(?:%[0-9a-f]{2})+/gi, decodeSafely);
  return [text, percent(text), unescaped(text), percent(unescaped(text))].some((variant) => fold(variant).includes(wanted));
}

/** Nennt die Datei den Namen, im offenen Editor oder auf der Platte? Solange der Editor nicht gesichert ist, tragen beide Verschiedenes, und bleiben kann jedes. Was sich nicht lesen lässt, zählt mit, auch
 *  eine Notiz, die Obsidian gerade lädt oder sichert. Fremde Kodierungen werden verlustbehaftet gelesen. */
async function namesFile(app: App, path: string, name: string): Promise<boolean> {
  const now = await readCurrentText(app, path);
  if (now.ok ? mentions(now.text ?? "", name) : now.reason === "read-failed" || now.reason === "busy") return true;
  if (now.ok && obsidianWritePorts(app).editorFor(path) === null) return false;
  try { return mentions(new TextDecoder().decode(await app.vault.adapter.readBinary(path)), name); } catch { return true; }
}

/** Die Dateien, in denen `file` noch genannt wird; eine unlesbare zählt mit. */
export async function filesMentioning(app: App, file: TFile): Promise<string[]> {
  const hits: string[] = [];
  for (const other of app.vault.getFiles()) {
    if (!TEXT_EXTENSIONS.has(other.extension.toLowerCase())) continue;
    if (await namesFile(app, other.path, file.name)) hits.push(other.path);
  }
  return hits.sort();
}

interface Spot { line: number; col: number; original: string; next: string }

/** Die umschreibbaren Stellen einer Notiz und die Zahl der Verweise auf `file`, die es nicht sind. */
function spotsIn(app: App, source: TFile, file: TFile, stubPath: string): { spots: Spot[]; open: number; seen: number } {
  const cache = app.metadataCache.getFileCache(source);
  // Nicht dekodiert vergleichen: der Cache hat Markdown-Ziele schon dekodiert, und ein Wikilink `%20` meint die Datei, die so heißt.
  const points = (link: string): boolean => app.metadataCache.getFirstLinkpathDest(getLinkpath(link), source.path) === file;
  const spots: Spot[] = [];
  let open = (cache?.frontmatterLinks ?? []).filter((l) => points(l.link)).length;
  let seen = open;
  for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
    if (!points(ref.link)) continue;
    seen += 1;
    const next = withMovedNames(ref.original, [[file.path, stubPath]]);
    const { start, end } = ref.position;
    if (next !== ref.original && start.line === end.line) spots.push({ line: start.line, col: start.col, original: ref.original, next });
    else open += 1;
  }
  return { spots, open, seen };
}

/** Die Dateien, die der Index als Quelle eines Verweises auf `file` führt. */
export function indexedSources(app: App, file: TFile): string[] {
  const resolved = (app.metadataCache as { resolvedLinks?: ResolvedLinks }).resolvedLinks;
  return [...linkSourcesTo(resolved, (target) => target === file.path).keys()];
}

/** Schreibt, was sich sicher umschreiben lässt. Zurück kommen die Quellen aus dem Index, in denen ein Verweis stehen blieb;
 *  was der Index nicht kennt, findet danach `filesMentioning`. */
export async function retargetReferences(app: App, file: TFile, stubPath: string, indexed: readonly string[], mentioning: readonly string[]): Promise<string[]> {
  const left: string[] = [];
  for (const path of new Set([...indexed, ...mentioning])) {
    const known = indexed.includes(path);
    const note = app.vault.getFileByPath(path);
    const now = note?.extension === "md" ? await readCurrentText(app, path) : null;
    if (!note || !now?.ok || now.text === null) { if (known) left.push(path); continue; }
    const text = plainNoteText(now.text);
    const lines = text.split("\n");
    const found = spotsIn(app, note, file, stubPath);
    let open = found.open;
    // Von links nach rechts je Zeile. `shift`: um so viel liegt der Rest der Zeile neben den Spalten des Cache. Steht der neue Verweis schon da, war das Sichern des letzten Laufs gescheitert, und der Cache
    // kennt noch die Platte.
    let row = -1, shift = 0;
    for (const s of found.spots.sort((a, b) => a.line - b.line || a.col - b.col)) {
      if (s.line !== row) { row = s.line; shift = 0; }
      const line = lines[s.line] ?? "", at = s.col + shift;
      if (line.startsWith(s.original, at)) lines[s.line] = line.slice(0, at) + s.next + line.slice(at + s.original.length);
      else if (!line.startsWith(s.next, at)) { open += 1; continue; }
      shift += s.next.length - s.original.length;
    }
    // Auch ohne Änderung: Trägt nur der offene Editor den neuen Verweis, sichert der Schreiber jetzt nach.
    const written = await replaceNoteGuarded(app, { pluginId: PLUGIN_ID, path, next: lines.join("\n"), expected: text });
    // Der Index nennt die Notiz, der Cache zeigt keinen Verweis: er hinkt, also bleibt das Original. Nicht gesichert zählt immer.
    if (!written.ok || (known && (open > 0 || found.seen === 0))) left.push(path);
  }
  return left;
}
