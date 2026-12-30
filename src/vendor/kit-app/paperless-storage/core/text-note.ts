// vendored from obsidian-kit@0.172.0, src/apps/paperless-storage/core/text-note.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Transkript-Notiz eines paperless-Dokuments: Eigenschaften, Text und Prüfsumme. Muster: image-to-markdown
// (`core/img-to-md`, Überschreiben nur nach Rückfrage); die Prüfsumme ersetzt dessen Sitzungsgedächtnis, weil
// „Von Hand geändert“ hier auch Tage später und auf einem anderen Gerät erkannt werden muss.

import { locateFrontmatter, parseFrontmatter, splitFrontmatter, type FmValue } from "../../../pure/frontmatter";
import { patchFrontmatter } from "../../../pure/frontmatter-patch";
import { quietBlock } from "../../../pure/quiet-code";
import { quietHead, quietMarks, type ParseYaml } from "../../../pure/quiet-marks";
import { wrapInFence } from "../../../kit/fences";
import { sha256HexUtf8 } from "../../../kit/sha256";

export const NOTE_ID_KEY = "paperless-id";
export const NOTE_SOURCE_KEY = "paperless-source";
/** Verweis auf die `.paperless`-Datei. Steht außerhalb der Prüfsumme: Obsidian zieht ihn beim Umbenennen nach. */
export const NOTE_FILE_KEY = "paperless-file";
const HASH_KEY = "paperless-text-hash";
const NAME_KEYS = { correspondent: "paperless-correspondent", documentType: "paperless-type", tags: "paperless-tags" } as const;
/** Alles, was ein erneuter Lauf setzt oder entfernt und was die Prüfsumme deckt; eigene Eigenschaften bleiben unberührt. */
const CHECKED_KEYS = [NOTE_ID_KEY, NOTE_SOURCE_KEY, "paperless-title", "paperless-date", ...Object.values(NAME_KEYS)];

export interface DocumentDetail {
  id: number;
  title: string;
  content: string;
  /** `YYYY-MM-DD`, `""` ohne. */
  date: string;
  correspondent: number | null;
  documentType: number | null;
  tags: number[];
}

/** Die Namen zu den Nummern eines Dokuments. `undefined`: nicht lesbar (Rechte), die Eigenschaft bleibt, wie sie ist;
 *  `null` bzw. leere Liste: das Dokument hat keine, die Eigenschaft entfällt. */
export interface DocumentNames {
  correspondent?: string | null;
  documentType?: string | null;
  tags?: string[];
  /** Nur ein Teil der Schlagworte ist lesbar: er füllt eine neue Notiz, ersetzt aber keine vorhandene Liste. */
  tagsPartial?: boolean;
}

export interface NoteInput {
  detail: DocumentDetail;
  names: DocumentNames;
  /** Adresse des Dokuments in paperless, ohne Zugangsdaten; `""` ohne. */
  source: string;
  /** Wikilink zur `.paperless`-Datei, `""` ohne. */
  stubLink: string;
}

/** Warum vor dem Schreiben gefragt wird: von Hand geändert, von einem anderen Server, oder nicht von hier (ohne Prüfsumme). */
export type ConfirmReason = "edited" | "other-source" | "foreign";

export type NotePlan =
  /** `confirm`: die vorhandene Notiz trägt Änderungen, die ein Schreiben verwürfe. `kept`: paperless hat keinen Text, der vorhandene bleibt. */
  | { ok: true; content: string; changed: boolean; confirm: ConfirmReason | null; kept: boolean }
  | { ok: false };

function checksum(text: string): string {
  const { data, body } = parseFrontmatter(text);
  const values = CHECKED_KEYS.map((key) => {
    const v = data[key];
    return v === undefined || v === "" ? null : Array.isArray(v) ? v.map(String) : String(v);
  });
  return sha256HexUtf8(JSON.stringify([values, body.replace(/\r\n/g, "\n").trim()]));
}

/** Was eine Notiz über ihre Herkunft sagt. `id` nur als einzelner Wert, eine Liste ist keine Kennung. */
export interface NoteIdentity {
  id: string | null;
  source: string;
  /** Trägt eine Prüfsumme, stammt also von hier. */
  written: boolean;
}

export function noteIdentity(text: string): NoteIdentity {
  const { data } = parseFrontmatter(text);
  const id = data[NOTE_ID_KEY];
  const source = data[NOTE_SOURCE_KEY];
  return { id: typeof id === "string" || typeof id === "number" ? String(id) : null, source: typeof source === "string" ? source : "", written: data[HASH_KEY] !== undefined };
}

/** Trägt ein geprüfter Eintrag Zeilen, die `parseFrontmatter` nicht liest (Folgezeile, Kommentar, Verschachtelung, zweiter oder
 *  gequoteter Schlüssel)? Die Prüfsumme sähe sie nicht, ein Schreiben verwürfe sie. */
function hasUnreadLines(text: string): boolean {
  const lines = locateFrontmatter(text)?.raw.split(/\r?\n/) ?? [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const head = /^(["']?)([\w-]+)\1[ \t]*:(.*)$/.exec(lines[i] ?? "");
    const key = head?.[2] ?? "";
    // Auch die Prüfsumme: ihre Zeile wird neu geschrieben und nähme Folgezeilen mit.
    if (key !== HASH_KEY && !CHECKED_KEYS.includes(key)) continue;
    if (head?.[1] !== "" || seen.has(key)) return true;
    seen.add(key);
    const list = (head[3] ?? "").trim() === "";
    // `parseFrontmatter` beendet eine Liste an der ersten Leerzeile: ein Punkt danach ist ungelesen.
    let gap = false;
    for (const line of lines.slice(i + 1)) {
      if (line.trim() === "") { gap = true; continue; }
      if (list && !gap && /^[ \t]*-[ \t]+/.test(line)) continue;
      if (/^[^\s#-]/.test(line)) break;
      return true;
    }
  }
  return false;
}

/** Baut die neue Notiz aus der vorhandenen (`""`: neu). `parse`: Obsidians `parseYaml`. `ok: false`: der Eigenschaften-Block lässt sich nicht sicher ändern. */
export function planTextNote(existing: string, input: NoteInput, parse: ParseYaml): NotePlan {
  const { detail, names, source, stubLink } = input;
  const set: Record<string, FmValue> = { [NOTE_ID_KEY]: detail.id };
  const remove: string[] = [];
  const put = (key: string, value: string | string[] | null | undefined): void => {
    if (value === undefined) return;
    if (value === null || value.length === 0) remove.push(key);
    else set[key] = value;
  };
  put(NOTE_SOURCE_KEY, source === "" ? undefined : source);
  put("paperless-title", detail.title);
  put("paperless-date", detail.date);
  put(NAME_KEYS.correspondent, names.correspondent);
  put(NAME_KEYS.documentType, names.documentType);
  if (!(names.tagsPartial === true && parseFrontmatter(existing).data[NAME_KEYS.tags] !== undefined)) put(NAME_KEYS.tags, names.tags);
  // Nur setzen, wenn er fehlt: was dort steht, kann von Hand ergänzt sein (zweiter Link, Zusatztext).
  if (stubLink !== "" && parseFrontmatter(existing).data[NOTE_FILE_KEY] === undefined) set[NOTE_FILE_KEY] = stubLink;

  const patched = patchFrontmatter(existing, { set, remove, create: true });
  if (!patched.ok) return { ok: false };
  // Titel und Namen kommen vom Server (`pure/quiet-marks`). Die Prüfsumme rechnet mit dem, was in der Notiz steht, auch mit dem unsichtbaren Zeichen: so erkennt sie auch eine ältere Fassung auf einem anderen Gerät.
  const head = splitFrontmatter(quietHead(patched.content, CHECKED_KEYS, parse)).head;
  const oldBody = splitFrontmatter(existing).body;
  // Kein Text vom Server löscht nie einen vorhandenen.
  const kept = detail.content.trim() === "" && oldBody.trim() !== "";
  // Der Text steht im Codeblock: er stammt aus fremden Dokumenten und bleibt Text (`quietBlock`, `quietMarks`).
  const body = kept ? oldBody : detail.content.trim() === "" ? "" : `${wrapInFence("text", quietMarks(quietBlock(detail.content.replace(/\r\n?/g, "\n"))))}\n`;
  const draft = (body === "" || head.endsWith("\n") ? head : `${head}\n`) + body;
  const hashed = patchFrontmatter(draft, { set: { [HASH_KEY]: checksum(draft) } });
  if (!hashed.ok) return { ok: false };
  if (existing === "") return { ok: true, content: hashed.content, changed: true, confirm: null, kept };

  const before = parseFrontmatter(existing).data;
  const identity = noteIdentity(existing);
  // Gleiche Nummer auf einem anderen Server ist ein anderes Dokument.
  const otherSource = identity.source !== "" && source !== "" && identity.source !== source;
  const unread = hasUnreadLines(existing);
  const untouched = !unread && !otherSource && before[HASH_KEY] === checksum(existing);
  // Behaltener Text, den jemand angefasst hat, wird nicht als eigener Stand abgesegnet: die alte Prüfsumme bleibt.
  const content = kept && !untouched ? draft : hashed.content;
  const changed = content !== existing;
  // Steht schon genau das da (bis auf die Prüfsumme), geht nichts verloren.
  const same = !unread && checksum(existing) === checksum(draft);
  const reason: ConfirmReason = otherSource ? "other-source" : identity.written ? "edited" : "foreign";
  return { ok: true, content, changed, confirm: changed && !untouched && !same ? reason : null, kept };
}
