// vendored from obsidian-kit@0.172.0, src/apps/paperless-storage/obsidian/text-note-runner.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „Text als Notiz holen“: ein Dokument je Aufruf, nur auf Befehl (kein Massenlauf, die Texte sind vertraulich und
// landen in Sync und Suchindex). Die Notiz wird über `paperless-id` wiedergefunden.

import { Notice, parseYaml, TFile, type App } from "obsidian";
import { PaperlessHttpError, PaperlessInsecureError, PaperlessTokenError } from "../../../kit/paperless-api";
import { t } from "../../../kit/i18n";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { askChoice } from "../../../kit-obsidian/choice-modal";
import { createNote, previewNotePath } from "../../../kit-obsidian/create-note";
import { readCurrentText } from "../../../kit-obsidian/file-snapshot";
import { replaceNoteGuarded } from "../../../kit-obsidian/guarded-write";
import { plainNoteText } from "../../../pure/note-edit";
import { vaultDirname } from "../../../pure/vault-path";
import { isInFolder } from "../../../kit/folder-scope";
import { NOTE_ID_KEY, noteIdentity, planTextNote, type ConfirmReason, type NoteIdentity, type NoteInput } from "../core/text-note";
import { PLUGIN_ID, paperlessConfig, resolveCacheFolder, type PaperlessSettings } from "../core/settings";
import { fetchDocumentDetail, fetchDocumentNames } from "./document-text";
import { findStubById } from "./stub-plan";
import { stubBaseName } from "./stub-name";
import type { Transport } from "./http";

export interface TextNoteDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
}

export interface TextNoteTarget {
  id: number;
  /** Die `.paperless`-Datei, von der aus gerufen wurde. */
  stub?: TFile;
  /** Ordner der neuen Notiz, wenn das Dokument keine `.paperless`-Datei im Vault hat. */
  folder: string;
}

/** Dokumente, deren Notiz gerade geholt wird: zwei Aufrufe legten sonst zwei Notizen an. */
const running = new WeakMap<App, Set<number>>();

/** Adresse des Dokuments ohne Zugangsdaten, Anfrage und Anker, die in der Server-URL stehen können. */
function sourceOf(settings: PaperlessSettings, id: number): string {
  try {
    const url = new URL(settings.serverUrl.trim());
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return `${url.href.replace(/\/+$/, "")}/documents/${id}/details`;
  } catch {
    return "";
  }
}

interface FoundNote {
  path: string;
  /** Heutiger Text (aus dem Editor, wenn offen), ohne BOM, mit `\n`. */
  text: string;
  identity: NoteIdentity;
}

/** Eine Notiz, deren Inhalt sich nicht prüfen lässt: es wird nichts geschrieben, und die Meldung nennt sie. */
interface UncheckedNote {
  path: string;
  /** Der Index kennt an ihr die Nummer des Dokuments; sonst liegt sie nur am Zielpfad. */
  carriesId: boolean;
  reason: "not-text" | "read-failed" | "busy";
  message: string;
}

/** Die Notizen zum Dokument: Kandidaten aus dem Cache-Index und der Zielpfad (der Index hinkt nach), geprüft am heutigen Text.
 *  Selbst geschriebene Notizen desselben Servers gehen fremden vor. */
async function findNotes(deps: TextNoteDeps, id: number, source: string, targetPath: string): Promise<{ notes: FoundNote[] } | { unchecked: UncheckedNote }> {
  const cache = resolveCacheFolder(deps.settings());
  const indexed = new Set(deps.app.vault.getMarkdownFiles()
    .filter((f) => !isInFolder(f.path, cache) && String(deps.app.metadataCache.getFileCache(f)?.frontmatter?.[NOTE_ID_KEY]) === String(id))
    .map((f) => f.path));
  const paths = new Set(indexed);
  if (targetPath !== "") paths.add(targetPath);
  const hits: FoundNote[] = [];
  for (const path of [...paths].sort((a, b) => a.localeCompare(b))) {
    const now = await readCurrentText(deps.app, path);
    if (!now.ok) {
      // Am Zielpfad darf etwas Unlesbares liegen, das nicht zum Dokument gehört: die neue Notiz bekommt dann den nächsten freien Namen.
      if (path === targetPath && !indexed.has(path) && now.reason === "not-text") continue;
      return { unchecked: { path, carriesId: indexed.has(path), reason: now.reason, message: now.message } };
    }
    if (now.text === null || !now.inIndex) continue;
    const text = plainNoteText(now.text);
    const identity = noteIdentity(text);
    if (identity.id === String(id)) hits.push({ path, text, identity });
  }
  const own = hits.filter((h) => h.identity.written && h.identity.source === source);
  return { notes: own.length > 0 ? own : hits };
}

function failureText(e: unknown, id: number): string {
  if (e instanceof PaperlessInsecureError) return t("insecureHttp");
  if (e instanceof PaperlessTokenError) return t("invalidToken");
  if (e instanceof PaperlessHttpError) {
    if (e.status === 401 || e.status === 403) return t("textNote.forbidden", id, e.status);
    // Paperless antwortet auch für Dokumente, die das Konto nicht sehen darf, mit 404 (gemessen 3.5.1).
    if (e.status === 404) return t("textNote.notFound", id);
    return t("textNote.failed", `HTTP ${e.status}`);
  }
  return e instanceof Error && e.message.startsWith("Unexpected paperless") ? t("textNote.failed", e.message) : t("notice.unreachable");
}

/** Die Meldung des Kit-Schreibers kann Pfade im Plugin-Ordner nennen: sie geht in die Konsole, nicht in die Notice. */
function writeFailed(detail: unknown): void {
  console.warn("[paperless-storage] could not write the text note", detail);
  new Notice(t("textNote.writeFailed"), 10000);
}

async function write(deps: TextNoteDeps, target: TextNoteTarget): Promise<void> {
  const { app } = deps;
  const settings = deps.settings();
  const cfg = paperlessConfig(settings);
  let input: Omit<NoteInput, "stubLink">;
  let unreadable: boolean;
  try {
    const detail = await fetchDocumentDetail(deps.transport, cfg, target.id);
    const read = await fetchDocumentNames(deps.transport, cfg, detail);
    input = { detail, names: read.names, source: sourceOf(settings, target.id) };
    unreadable = read.unreadable;
  } catch (e) {
    new Notice(failureText(e, target.id), 10000);
    return;
  }

  const stub = target.stub ?? (await findStubById(app, target.id)) ?? undefined;
  const folder = stub ? vaultDirname(stub.path) : target.folder;
  const name = stub ? stub.basename : stubBaseName(app, input.detail.title === "" ? t("documentFallback", target.id) : input.detail.title);
  const preview = await previewNotePath(app, { folder, name, ifExists: "reject" });
  const search = await findNotes(deps, target.id, input.source, !preview.ok && preview.code === "exists" ? preview.path : "");
  if ("unchecked" in search) {
    const { path, carriesId, reason, message } = search.unchecked;
    console.warn("[paperless-storage] could not read a note of the document", message);
    // `busy`: `message` ist schon der Satz mit dem Namen der Notiz.
    new Notice(reason === "busy" ? message : carriesId ? t(reason === "not-text" ? "textNote.notText" : "textNote.unreadable", path, target.id) : t("textNote.targetUnreadable", path), 15000);
    return;
  }
  const found = search.notes;
  const linkFrom = (path: string): string => (stub ? `[[${app.metadataCache.fileToLinktext(stub, path, false)}]]` : "");
  const hintsFor = (kept: boolean): string[] => [
    unreadable ? t("textNote.namesMissing") : "",
    kept ? t("textNote.textKept") : input.detail.content.trim() === "" ? t("textNote.noText") : "",
  ].filter(Boolean);
  const done = (text: string, kept = false): void => {
    const hints = hintsFor(kept);
    new Notice([text, ...hints].join("\n"), hints.length > 0 ? 10000 : 5000);
  };
  const create = async (): Promise<void> => {
    const plan = planTextNote("", { ...input, stubLink: linkFrom(folder) }, parseYaml);
    if (!plan.ok) { new Notice(t("textNote.failed", t("textNote.unreadableProperties"))); return; }
    const created = await createNote(app, { folder, name, content: plan.content, caller: PLUGIN_ID });
    if (!created.ok) { writeFailed(created.message); return; }
    done(t("textNote.created", created.path));
    await app.workspace.getLeaf(false).openFile(created.file);
  };

  if (found.length > 1) {
    const paths = found.map((n) => n.path).join(", ");
    // Mehrere eigene Kopien: nur melden. Ist keine die eigene dieses Servers, geht eine neue daneben.
    if (found.every((n) => n.identity.written && n.identity.source === input.source)) { new Notice(t("textNote.multiple", target.id, paths), 15000); return; }
    const choice = await askChoice(app, { title: t("command.textNote"), message: t("textNote.multipleForeign", target.id, paths), cancelLabel: t("confirm.cancel"), options: [{ value: "new", label: t("confirm.newNote"), cta: true }] });
    if (choice === "new") await create();
    return;
  }
  const note = found[0];
  if (!note) { await create(); return; }

  const plan = planTextNote(note.text, { ...input, stubLink: linkFrom(note.path) }, parseYaml);
  if (!plan.ok) { new Notice(t("textNote.unparseable", note.path), 10000); return; }
  if (plan.changed && plan.confirm !== null) {
    const choice = await askOverwrite(app, plan.confirm, note.path, plan.kept);
    if (choice === "new") { await create(); return; }
    if (choice !== "overwrite") { new Notice(t("textNote.kept", note.path)); return; }
  }
  // Kit-Schreiber: sichert den Stand und ersetzt nur genau den Text, gegen den geplant wurde (auch im offenen Editor). Ist nichts zu ändern, prüft er, ob der Text auf der Platte steht: Das Sichern des
  // letzten Aufrufs kann gescheitert sein.
  const written = await replaceNoteGuarded(app, { pluginId: PLUGIN_ID, path: note.path, next: plan.changed ? plan.content : note.text, expected: note.text });
  if (!written.ok) {
    if (written.reason === "changed") new Notice(t("textNote.changedMeanwhile", note.path), 10000);
    else if (written.reason === "busy") new Notice(written.message, 10000);
    else writeFailed(written.message);
    return;
  }
  done(t(plan.changed ? "textNote.updated" : "textNote.unchanged", note.path), plan.kept);
  const file = app.vault.getFileByPath(note.path);
  if (file) await app.workspace.getLeaf(false).openFile(file);
}

/** Von Hand Geändertes: ja oder nein. Eine fremde Notiz oder ein anderer Server: auch eine neue Notiz daneben. */
async function askOverwrite(app: App, reason: ConfirmReason, path: string, kept: boolean): Promise<"overwrite" | "new" | null> {
  const title = t("confirm.overwrite.title");
  const cancelLabel = t("confirm.cancel");
  const reasonKey = reason === "edited" ? "confirm.edited.body" : reason === "foreign" ? "confirm.foreign.body" : "confirm.otherSource.body";
  const message = `${t(reasonKey, path)} ${t(kept ? "confirm.effect.keepText" : "confirm.effect.replace")}`;
  if (reason === "edited") {
    return (await confirmAction(app, { title, message, confirmLabel: t("confirm.overwrite.ok"), cancelLabel })) ? "overwrite" : null;
  }
  return await askChoice(app, {
    title,
    message,
    cancelLabel,
    options: [
      { value: "new", label: t("confirm.newNote"), cta: true },
      { value: "overwrite", label: t("confirm.overwrite.ok"), destructive: true },
    ],
  });
}

export async function fetchTextNote(deps: TextNoteDeps, target: TextNoteTarget): Promise<void> {
  const busy = running.get(deps.app) ?? new Set<number>();
  running.set(deps.app, busy);
  if (busy.has(target.id)) return;
  busy.add(target.id);
  try {
    await write(deps, target);
  } catch (e) {
    writeFailed(e);
  } finally {
    busy.delete(target.id);
  }
}
