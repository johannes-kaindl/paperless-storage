// vendored from obsidian-kit@0.131.0, src/apps/paperless-storage/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Die Befehle des Plugins am Obsidian-CLI (Vertrag: code-kit `cli-contract`, Anmeldung: obsidian-kit `cli-actions`). Jede Aktion uebersetzt nur:
 *  Suche, Stub-Plan, Titelabgleich und Cache-Plan sind dieselben Funktionen, die Suchdialog und Paletten-Befehle rufen. Keine Antwort traegt den
 *  Token, die Server-Adresse oder Text, den der Server zu einem Fehler mitschickt. Die Texte sind Englisch und laufen nicht ueber die Sprachtexte. */
import type { App, Plugin, TFile } from "obsidian";
import { cliScopeFiles, cliTargetLabel, registerCliActions, type CliAction, type CliCall, type CliRegistration, type CliTarget } from "../../../kit-obsidian/cli-actions";
import { realClock, type ClockPort } from "../../../kit-obsidian/clock";
import { CliActionError, cliNumberParam, cliStateText, type CliOutcome } from "../../../kit/cli-contract";
import { errorMessage } from "../../../kit/error-message";
import { parseSearchPage, searchRequest, SEARCH_LIMIT, TEXT_TIMEOUT_MS, type ApiConfig, type SearchPage } from "../core/paperless-api";
import { PaperlessHttpError } from "../core/errors";
import { isConfigured, resolveCacheFolder, type PaperlessSettings } from "../core/settings";
import type { Transport } from "./http";
import type { CacheStore } from "./cache-store";
import { planStub, type StubPlan } from "./stub-plan";
import { collectTitleChanges, plannedRenames, type TitleChanges } from "./title-sync-runner";

/** Dieselben Abhaengigkeiten wie Einbettung und Befehle. */
export interface PaperlessCliHost {
  app: App;
  settings: () => PaperlessSettings;
  transport: Transport;
  cache: CacheStore;
}

/** Gesamtfrist der Titel-Vorschau: eine Anfrage je Dokument, nacheinander; danach endet der Aufruf als Fehler. */
export const SYNC_DEADLINE_MS = 240_000;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const ids = (list: readonly number[]): string => list.map((id) => `#${id}`).join(", ");

function connection(host: PaperlessCliHost): ApiConfig {
  const s = host.settings();
  if (!isConfigured(s)) {
    throw new CliActionError("refused", "Paperless Storage is not set up: the server URL or the API token is missing", "Set both in the settings of the plugin.");
  }
  return { serverUrl: s.serverUrl, apiToken: s.apiToken };
}

const rejected = (status?: number): CliActionError =>
  new CliActionError("refused", `the paperless server rejected the API token${status === undefined ? " (HTTP 401 or 403)" : ` (HTTP ${status})`}`, "Check the token in the settings of the plugin.");

/** Ein Fehler der Anfrage in eigenen Worten: weder Koerper noch Meldung des Netzwerk-Stacks gehen in die Antwort (Adresse, Zugangsdaten). */
function requestError(e: unknown): CliActionError {
  if (!(e instanceof PaperlessHttpError)) {
    return new CliActionError("failed", `the paperless server could not be reached, or did not answer within ${TEXT_TIMEOUT_MS / 1000} s`, "Check the server URL and the network.");
  }
  if (e.status === 401 || e.status === 403) return rejected(e.status);
  return new CliActionError("failed", `the paperless server answered HTTP ${e.status}`, "Check the server URL in the settings of the plugin.");
}

async function search(host: PaperlessCliHost, call: CliCall): Promise<CliOutcome> {
  const limit = cliNumberParam(call.values, "limit", { fallback: SEARCH_LIMIT, min: 1, max: SEARCH_LIMIT, whole: true });
  const query = call.values["query"] ?? "";
  if (query.trim() === "") throw new CliActionError("usage", 'parameter "query" is empty', "Give words to search for.");
  const cfg = connection(host);
  let text: string;
  try {
    text = await host.transport.text(searchRequest(cfg, query));
  } catch (e) {
    throw requestError(e);
  }
  let page: SearchPage;
  try {
    page = parseSearchPage(text, limit);
  } catch {
    throw new CliActionError("failed", "the answer of the server is not a paperless search result", "Check that the server URL points at paperless-ngx.");
  }
  const shown = page.results.length;
  const more = page.matches === null ? (page.truncated ? "; the server has more" : "") : `; matches on the server: ${page.matches}`;
  return {
    summary: shown === 0 ? `No document matches "${query}" on the paperless server.` : `Showing ${count(shown, "document")} for "${query}" on the paperless server${more}.`,
    effect: "none",
    details: page.results.map((r) => `#${r.id} ${r.title === "" ? "(no title)" : r.title}`),
    data: { query, shown, ...(page.matches === null ? {} : { matches: page.matches }), truncated: page.truncated, items: page.results.map((r) => ({ id: r.id, title: r.title })) },
  };
}

/** Wie viele Notizen auf eine der Dateien zeigen, die einen neuen Namen bekaemen; deren Links zieht Obsidian beim Umbenennen nach. */
function linkingNotes(app: App, paths: ReadonlySet<string>): number {
  const resolved = (app.metadataCache as { resolvedLinks?: Record<string, Record<string, number>> }).resolvedLinks ?? {};
  return Object.values(resolved).filter((targets) => Object.keys(targets).some((to) => paths.has(to))).length;
}

/** Wo die Vorschau keine ist. Ein abgelehnter Token bei einzelnen Dokumenten (Rechte) laesst die Vorschau der uebrigen stehen, wie in der Oberflaeche. */
function titleErrors(changes: TitleChanges): void {
  if (changes.authFailed && changes.checked.length === 0) throw rejected();
  const asked = changes.checked.length + changes.missing.length + changes.failed.length;
  if (changes.timedOut) {
    throw new CliActionError("failed", `the preview stopped after ${SYNC_DEADLINE_MS / 1000} s: ${asked} of ${count(changes.documents, "document")} were asked, no list is given`, "Narrow the scope with folder=.");
  }
  if (changes.failed.length > 0 && changes.failed.length === asked) {
    throw new CliActionError("failed", `none of the ${count(changes.documents, "document")} could be checked: the paperless server did not answer or answered with errors`, "Check the server URL and the network.");
  }
}

async function previewTitles(host: PaperlessCliHost, call: CliCall, clock: ClockPort): Promise<CliOutcome> {
  const cfg = connection(host);
  const target: CliTarget = call.target ?? { kind: "all" };
  const label = cliTargetLabel(target);
  const files = cliScopeFiles(host.app, target).filter((f) => f.extension === "paperless");
  const changes = await collectTitleChanges(host, cfg, files, { ms: SYNC_DEADLINE_MS, clock });
  titleErrors(changes);

  const moves = plannedRenames(host.app, changes.plans);
  const oldTitle = new Map(changes.stubs.map((s) => [s.path, s.stub.title]));
  const items = moves.map((m, i) => ({ path: m.from, to: m.to, title: oldTitle.get(m.from) ?? "", new_title: changes.plans[i]?.newTitle ?? "" }));
  const linkedFrom = linkingNotes(host.app, new Set(moves.filter((m) => m.from !== m.to).map((m) => m.from)));
  const gaps = [
    changes.missing.length > 0 ? `${count(changes.missing.length, "document is", "documents are")} not on the server` : "",
    changes.failed.length > 0 ? `${count(changes.failed.length, "document")} could not be checked` : "",
    changes.authFailed ? "the server rejected the API token for some of them" : "",
    changes.unreadable.length > 0 ? `${count(changes.unreadable.length, ".paperless file")} could not be read` : "",
  ].filter(Boolean);
  const tail = gaps.length === 0 ? "" : `; ${gaps.join(", ")}`;
  let summary: string;
  if (moves.length > 0) summary = `Would rename ${count(moves.length, "stub")} in ${label} to the titles on the server (${changes.checked.length} of ${count(changes.documents, "document")} answered)${tail}.`;
  else if (changes.stubs.length === 0) summary = `No readable .paperless file in ${label}${tail}.`;
  else summary = `No title to change in ${label} (${changes.checked.length} of ${count(changes.documents, "document")} answered)${tail}.`;
  return {
    summary,
    effect: moves.length > 0 ? "changed" : "unchanged",
    ...(moves.length > 0 ? { paths: moves.map((m) => m.to) } : {}),
    details: [
      ...items.map((i) => `${i.path} -> ${i.to} (title "${i.title}" -> "${i.new_title}")`),
      ...(moves.length > 0 ? [`${count(linkedFrom, "note links", "notes link")} to what would be renamed; Obsidian updates those links`] : []),
      ...(changes.missing.length > 0 ? [`not on the server (404): ${ids(changes.missing)}`] : []),
      ...(changes.failed.length > 0 ? [`could not be checked: ${ids(changes.failed)}`] : []),
      ...changes.unreadable.map((p) => `${p}: not a readable stub, left as it is`),
    ],
    data: {
      scope: label, stubs: changes.stubs.length, documents: changes.documents, answered: changes.checked.length, not_found: changes.missing,
      unchecked: changes.failed, rejected: changes.authFailed, unreadable: changes.unreadable, would_rename: moves.length, linked_from: linkedFrom, items,
    },
  };
}

async function stubPlanOf(host: PaperlessCliHost, call: CliCall): Promise<{ note: TFile; id: number; title: string; plan: StubPlan }> {
  const id = cliNumberParam(call.values, "id", { fallback: 0, min: 1, max: Number.MAX_SAFE_INTEGER, whole: true });
  const title = call.values["title"] ?? "";
  if (title.trim() === "") throw new CliActionError("usage", 'parameter "title" is empty', "Give the title of the document, as the search shows it.");
  if (call.target?.kind !== "file") throw new CliActionError("usage", "name the note with path= or file=");
  const note = call.target.file;
  if (note.extension !== "md") throw new CliActionError("usage", `${note.path} is not a Markdown note`, "path= takes the note the stub file is created next to.");
  return { note, id, title, plan: await planStub(host.app, { id, title }, note.path, title) };
}

const embedOf = (app: App, file: TFile, notePath: string): string => `![[${app.metadataCache.fileToLinktext(file, notePath)}]]`;

function stubThere(host: PaperlessCliHost, note: TFile, id: number, file: TFile): CliOutcome {
  const embed = embedOf(host.app, file, note.path);
  return {
    summary: `Nothing to create: ${file.path} already stands for document #${id}.`,
    effect: "unchanged",
    details: [`embed for ${note.path}: ${embed}`],
    data: { note: note.path, id, stub: file.path, exists: true, embed },
  };
}

async function previewStub(host: PaperlessCliHost, call: CliCall): Promise<CliOutcome> {
  const { note, id, plan } = await stubPlanOf(host, call);
  if (plan.kind === "existing") return stubThere(host, note, id, plan.file);
  return {
    summary: `Would create ${plan.path} for document #${id}, next to ${note.path}; the note itself stays as it is.`,
    effect: "created",
    paths: [plan.path],
    data: { note: note.path, id, stub: plan.path, exists: false },
  };
}

async function createStub(host: PaperlessCliHost, call: CliCall): Promise<CliOutcome> {
  const { note, id, plan } = await stubPlanOf(host, call);
  if (plan.kind === "existing") return stubThere(host, note, id, plan.file);
  const file = await host.app.vault.create(plan.path, plan.content);
  const embed = embedOf(host.app, file, note.path);
  return {
    summary: `Created ${file.path} for document #${id}, next to ${note.path}; the note itself was not changed.`,
    effect: "created",
    paths: [file.path],
    details: [`embed for ${note.path}: ${embed}`],
    data: { note: note.path, id, stub: file.path, exists: false, embed },
  };
}

const folderLabel = (folder: string): string => (folder === "" ? "(vault root, never cleared)" : cliStateText(folder));

/** Der Cache-Plan der Oberflaeche. Ein Ordner, der nur in anderer Schreibung da ist, ist eine Ablehnung (wie die Meldung des Befehls). */
function clearTargets(host: PaperlessCliHost): { folder: string; victims: TFile[]; exists: boolean } {
  const plan = host.cache.clearPlan();
  if (plan.ok) return { folder: resolveCacheFolder(host.settings()), victims: plan.victims, exists: true };
  if (plan.existing.length > 0) {
    throw new CliActionError(
      "refused",
      `nothing is removed: the cache folder "${plan.folder}" does not exist, only "${plan.existing.join('", "')}" with a different spelling`,
      "To clear it, enter that name as the cache folder in the settings of the plugin.",
    );
  }
  return { folder: plan.folder, victims: [], exists: false };
}

const pdfs = (files: readonly TFile[]): number => files.filter((f) => f.extension === "pdf").length;

function nothingCached(folder: string, exists: boolean): CliOutcome {
  const why = exists ? "holds no .pdf or .json file" : "does not exist";
  return { summary: `Nothing to remove: the cache folder "${folderLabel(folder)}" ${why}.`, effect: "unchanged", data: { cache_folder: folder, documents: 0, files: 0 } };
}

function previewClear(host: PaperlessCliHost): CliOutcome {
  const { folder, victims, exists } = clearTargets(host);
  if (victims.length === 0) return nothingCached(folder, exists);
  const paths = victims.map((f) => f.path);
  return {
    summary: `Would move ${count(victims.length, "file")} (${count(pdfs(victims), "PDF")}) from the cache folder "${folderLabel(folder)}" to the trash.`,
    effect: "deleted",
    paths,
    details: paths,
    data: { cache_folder: folder, documents: pdfs(victims), files: victims.length },
  };
}

async function runClear(host: PaperlessCliHost): Promise<CliOutcome> {
  const { folder, victims, exists } = clearTargets(host);
  if (victims.length === 0) return nothingCached(folder, exists);
  const removed: TFile[] = [];
  try {
    await host.cache.remove(victims, (f) => removed.push(f));
  } catch (e) {
    const paths = removed.map((f) => f.path);
    throw new CliActionError(
      "failed",
      `removing from the cache folder "${folderLabel(folder)}" failed after ${removed.length} of ${count(victims.length, "file")}: ${errorMessage(e)}`,
      "Run it again with dry-run to see what is left.",
      { effect: paths.length > 0 ? "deleted" : "unknown", paths, data: { cache_folder: folder, files: removed.length } },
    );
  }
  const paths = removed.map((f) => f.path);
  return {
    summary: `Moved ${count(removed.length, "file")} (${count(pdfs(removed), "PDF")}) from the cache folder "${folderLabel(folder)}" to the trash.`,
    effect: "deleted",
    paths,
    details: paths,
    data: { cache_folder: folder, documents: pdfs(removed), files: removed.length },
  };
}

export function paperlessStorageCliActions(host: PaperlessCliHost, clock: ClockPort = realClock): CliAction[] {
  return [
    {
      name: "search",
      description: `Search the documents on the paperless server, the search of "Insert document": id and title of at most ${SEARCH_LIMIT} hits. Sends one request with the stored sign-in and waits at most ${TEXT_TIMEOUT_MS / 1000} s. Writes nothing.`,
      writes: false,
      params: [
        { name: "query", value: "<words>", description: "What to search for, as paperless reads it.", required: true },
        { name: "limit", value: "<n>", description: `At most this many hits, 1 to ${SEARCH_LIMIT} (default ${SEARCH_LIMIT}).` },
      ],
      run: (call) => search(host, call),
    },
    {
      name: "sync-titles",
      description: `Preview of "Synchronize document titles" for the .paperless files in a folder (folder=) or in the whole vault (all): asks the server for the current title of each document, one request each, at most ${SYNC_DEADLINE_MS / 1000} s in all, and lists the files that would be renamed with their new names. The app shows this and asks before it writes, so the CLI never writes: a real run answers needs-review. Applied in the app, renaming goes through Obsidian, which also updates the links in other notes (data.linked_from), and the former names and contents are saved in the plugin folder.`,
      writes: true,
      dryRun: true,
      review: true,
      scope: ["folder", "all"],
      preview: (call) => previewTitles(host, call, clock),
      run: () => { throw new CliActionError("needs-review", "the title sync is applied in the app only"); },
    },
    {
      name: "create-stub",
      description: 'Create the .paperless file for one paperless document next to a note (path= or file=): the file half of "Insert document". Writes nothing into the note; the answer gives the embed to put there (data.embed). If the vault already holds a .paperless file for the id, nothing is created and the answer names it. Asks no server: id= and title= are taken as given.',
      writes: true,
      dryRun: true,
      scope: ["path", "file"],
      params: [
        { name: "id", value: "<n>", description: "The id of the document in paperless.", required: true },
        { name: "title", value: "<text>", description: "The title of the document; the file is named after it.", required: true },
      ],
      preview: (call) => previewStub(host, call),
      run: (call) => createStub(host, call),
    },
    {
      name: "clear-cache",
      description: 'The command "Clear document cache": move every .pdf and .json file below the cache folder of the settings to the trash, as Obsidian is set up to delete. Documents are downloaded again the next time they are shown. Needs the switch delete.',
      writes: true,
      dryRun: true,
      confirm: "delete",
      writesTo: { description: "removes the .pdf and .json files below the cache folder of the settings", state: "cache_folder" },
      preview: () => previewClear(host),
      run: () => runClear(host),
    },
  ];
}

/** Was der Statusbefehl zeigt: Schalter und kurze Werte, ohne Server-Adresse und ohne Token (nur ob beides hinterlegt ist). */
export function paperlessStorageCliState(host: PaperlessCliHost): Record<string, unknown> {
  const s = host.settings();
  const cache = host.cache.clearPlan();
  return {
    configured: isConfigured(s),
    server_url_set: s.serverUrl.trim() !== "",
    token_set: s.apiToken.trim() !== "",
    cache_folder: folderLabel(resolveCacheFolder(s)),
    hide_cache_folder: s.hideCacheFolder,
    file_version: s.fileVersion === "original" ? "original" : "archive",
    stubs: host.app.vault.getFiles().filter((f) => f.extension === "paperless").length,
    cached_pdfs: cache.ok ? pdfs(cache.victims) : 0,
  };
}

export function registerPaperlessStorageCli(plugin: Plugin, host: PaperlessCliHost, clock: ClockPort = realClock): CliRegistration {
  return registerCliActions(plugin, paperlessStorageCliActions(host, clock), { state: () => paperlessStorageCliState(host) });
}
