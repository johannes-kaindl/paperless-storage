// vendored from obsidian-kit@0.169.0, src/apps/paperless-storage/obsidian/offload-runner.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „Nach paperless auslagern“: eine PDF je Aufruf hochladen, auf die Dokumentnummer warten, das Original byte-weise gegen den Download prüfen,
// Verweise auf eine `.paperless`-Datei umschreiben und erst dann das Original in den Obsidian-Papierkorb legen. Ohne bestätigte Nummer ändert
// sich im Vault nichts. Die Task-Nummer bleibt gemerkt, damit ein zweiter Aufruf wartet statt noch einmal hochzuladen.

import { Notice, type App, type TFile } from "obsidian";
import {
  PaperlessHttpError,
  PaperlessInsecureError,
  PaperlessTokenError,
  documentFileRequest,
  documentMetaRequest,
  parseDocumentMeta,
  parseTaskResponse,
  parseUploadResponse,
  taskRequest,
  uploadRequest,
  type PaperlessConfig,
} from "../../../kit/paperless-api";
import { bytesEqual } from "../../../kit/bytes-equal";
import { t } from "../../../kit/i18n";
import { errorMessage } from "../../../kit/error-message";
import { vaultDirname } from "../../../pure/vault-path";
import { isInFolder } from "../../../kit/folder-scope";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { createDeviceStore } from "../../../kit-obsidian/device-store";
import { nonUtf8Linkers } from "../../../kit-obsidian/non-utf8-linkers";
import { createExclusive } from "../../../kit-obsidian/path-reservation";
import { PLUGIN_ID, paperlessConfig, resolveCacheFolder, type PaperlessSettings } from "../core/settings";
import { findStubById } from "./stub-plan";
import { stubBaseName } from "./stub-name";
import { serializeStub } from "../core/stub";
import { firstFreeName } from "../../../kit/filename-policy";
import { joinVaultPath } from "../../../pure/vault-path";
import { filesMentioning, indexedSources, retargetReferences } from "./offload-links";
import type { Transport } from "./http";

export interface OffloadDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
  /** Für Tests; sonst 2 s Takt und 15 min Geduld. */
  poll?: { intervalMs: number; timeoutMs: number };
}

/** Pfade, deren Auslagerung gerade läuft. */
const running = new WeakMap<App, Set<string>>();

/** Eine gemerkte Task gilt nur für denselben Server und höchstens einen Tag: ein unbekannter Auftrag bliebe sonst für immer „läuft noch“.
 *  Steht die Dokumentnummer fest, gilt der Eintrag ohne Frist, sonst lüde ein späterer Lauf ein zweites Mal hoch; geprüft wird sie ohnehin neu. */
interface Pending { task: string; server: string; at: number; id?: number }
const PENDING_MAX_AGE_MS = 24 * 60 * 60_000;

function pendingStore(app: App) {
  return createDeviceStore(app, PLUGIN_ID).value<Record<string, Pending>>("offload-pending", {
    fallback: {},
    parse: (raw) => (typeof raw === "object" && raw !== null && Object.values(raw).every((v) => typeof (v as Partial<Pending> | null)?.task === "string") ? (raw as Record<string, Pending>) : undefined),
  });
}

function pendingEntry(app: App, path: string, server: string): Pending | undefined {
  const entry = pendingStore(app).get()[path];
  return entry && entry.server === server && (entry.id !== undefined || Date.now() - entry.at < PENDING_MAX_AGE_MS) ? entry : undefined;
}

function remember(app: App, path: string, entry: Pending | null): void {
  const store = pendingStore(app);
  const { [path]: _old, ...rest } = store.get();
  store.set(entry === null ? rest : { ...rest, [path]: entry });
}

function failureText(e: unknown, step: "upload" | "task" | "verify"): string {
  if (e instanceof PaperlessInsecureError) return t("insecureHttp");
  if (e instanceof PaperlessTokenError) return t("invalidToken");
  if (e instanceof PaperlessHttpError) {
    if (e.status === 403) return t(step === "task" ? "offload.noTaskRight" : "offload.noAddRight");
    if (e.status === 401) return t("invalidToken");
    return t("offload.failed", `HTTP ${e.status}`);
  }
  return e instanceof Error && e.message.startsWith("Unexpected paperless") ? t("offload.failed", e.message) : t("notice.unreachable");
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, ms); });

/** Die Dokumentnummer der Task; `null`, wenn es keine gibt (die Meldung steht dann schon da). */
async function waitForDocument(deps: OffloadDeps, cfg: PaperlessConfig, path: string, taskId: string): Promise<number | null> {
  const { intervalMs, timeoutMs } = deps.poll ?? { intervalMs: 2000, timeoutMs: 15 * 60_000 };
  const start = Date.now();
  for (;;) {
    const state = parseTaskResponse(await deps.transport.text(taskRequest(cfg, taskId)), taskId);
    if (state.state === "done") return state.documentId;
    if (state.state === "failed") {
      // Ein gescheiterter Auftrag wird nie fertig: der nächste Aufruf lädt neu hoch.
      remember(deps.app, path, null);
      new Notice(t("offload.taskFailed", path, state.message), 15000);
      return null;
    }
    if (Date.now() - start >= timeoutMs) { new Notice(t("offload.stillRunning", path), 15000); return null; }
    await sleep(intervalMs);
  }
}

/** Titel und Original eines Dokuments, das es gibt (nicht im Papierkorb: dann antwortet paperless mit 404). */
async function remoteDocument(deps: OffloadDeps, cfg: PaperlessConfig, id: number): Promise<{ title: string; bytes: Uint8Array }> {
  const meta = parseDocumentMeta(await deps.transport.text(documentMetaRequest(cfg, id)));
  return { title: meta.title, bytes: new Uint8Array(await deps.transport.binary(documentFileRequest(cfg, id, "original"))) };
}

/** Byte-gleich zur Datei, wie sie jetzt im Vault liegt? */
async function sameAsLocal(app: App, file: TFile, remote: Uint8Array): Promise<boolean> {
  return bytesEqual(remote, new Uint8Array(await app.vault.readBinary(file)));
}

/** Die `.paperless`-Datei neben der PDF. Ihr Name ist im ganzen Vault eindeutig: die Links werden nur im Namen umgeschrieben, ein zweites
 *  `Beleg.paperless` in einem anderen Ordner zöge sie sonst auf ein fremdes Dokument. */
async function stubBeside(app: App, file: TFile, id: number, title: string): Promise<TFile | null> {
  const dir = vaultDirname(file.path);
  const existing = await findStubById(app, id);
  // Erst nach dem `await` lesen: ein zweiter Lauf kann inzwischen einen Namen belegt haben.
  const files = app.vault.getFiles();
  const taken = new Set(files.map((f) => f.name.toLowerCase()));
  if (existing && vaultDirname(existing.path) === dir && files.filter((f) => f.name.toLowerCase() === existing.name.toLowerCase()).length === 1) return existing;
  // `%` und Klammern brächen umgeschriebene Markdown-Links.
  const base = stubBaseName(app, title === "" ? file.basename : title).replace(/[%()]/g, "_");
  const name = firstFreeName(`${base}.paperless`, "file", (n) => taken.has(n.toLowerCase()));
  return createExclusive(app, joinVaultPath(dir, name), serializeStub({ id, title }));
}

async function offload(deps: OffloadDeps, file: TFile, progress: Notice): Promise<void> {
  const { app } = deps;
  const cfg = paperlessConfig(deps.settings());
  const path = file.path;
  let step: "upload" | "task" | "verify" = "upload";
  let id: number;
  let title: string;
  try {
    let entry = pendingEntry(app, path, cfg.serverUrl);
    if (entry === undefined) {
      const bytes = new Uint8Array(await app.vault.readBinary(file));
      progress.setMessage(t("offload.uploading", path));
      const task = parseUploadResponse(await deps.transport.text(uploadRequest(cfg, { fileName: file.name, bytes, title: file.basename })));
      entry = { task, server: cfg.serverUrl, at: Date.now() };
      remember(app, path, entry);
    }
    step = "task";
    progress.setMessage(t("offload.waiting", path));
    const done = entry.id ?? (await waitForDocument(deps, cfg, path, entry.task));
    if (done === null) return;
    id = done;
    remember(app, path, { ...entry, id });
    step = "verify";
    const remote = await remoteDocument(deps, cfg, id);
    if (!(await sameAsLocal(app, file, remote.bytes))) {
      remember(app, path, null);
      new Notice(t("offload.differs", path, id), 15000);
      return;
    }
    title = remote.title;
  } catch (e) {
    // Gemerkte Nummer, die es nicht mehr gibt: der nächste Lauf lädt neu hoch.
    if (step === "verify" && e instanceof PaperlessHttpError && e.status === 404) remember(app, path, null);
    new Notice(failureText(e, step), 15000);
    return;
  }

  const stub = await stubBeside(app, file, id, title);
  if (!stub) { new Notice(t("offload.failed", t("offload.stubTaken")), 15000); return; }
  const open = await retargetReferences(app, file, stub.path, indexedSources(app, file), await filesMentioning(app, file));
  // Reihenfolge: erst der (womöglich lange) Download, dann die Verweise, dann die lokalen Bytes, dann sofort löschen.
  const again = await remoteDocument(deps, cfg, id);
  const left = [...new Set([...open, ...(await filesMentioning(app, file))])].sort();
  if (left.length > 0) { new Notice(t("offload.keptOriginal", stub.path, path, left.join(", ")), 20000); return; }
  // Auch umbenannt während des Laufs: dann nichts löschen, die Verweise wurden für den alten Ort geprüft.
  if (file.path !== path || !(await sameAsLocal(app, file, again.bytes))) {
    remember(app, path, null);
    new Notice(t("offload.changedLate", path, id, stub.path), 20000);
    return;
  }
  // Immer in den Vault-Papierkorb `.trash/`: `fileManager.trashFile` folgt der Einstellung und kann endgültig löschen.
  await app.vault.adapter.trashLocal(file.path);
  if (await app.vault.adapter.exists(path)) { new Notice(t("offload.trashFailed", path, stub.path), 20000); return; }
  remember(app, path, null);
  new Notice(t("offload.done", path, stub.path), 8000);
}

/** Fragt nach, lagert dann aus. Wirft nie. */
export async function offloadDocument(deps: OffloadDeps, file: TFile): Promise<void> {
  const { app } = deps;
  const busy = running.get(app) ?? new Set<string>();
  running.set(app, busy);
  if (busy.has(file.path)) return;
  const key = file.path;
  busy.add(key);
  let progress: Notice | null = null;
  try {
    if (isInFolder(file.path, resolveCacheFolder(deps.settings()))) { new Notice(t("offload.isCache")); return; }
    // Eine verlinkende Notiz, die kein UTF-8 ist, verlöre beim Umschreiben ihre Umlaute: dann gar nicht erst hochladen.
    const bad = await nonUtf8Linkers(app, file.path);
    if (bad.length > 0) { new Notice(t("offload.notUtf8", bad.join(", ")), 15000); return; }
    const go = await confirmAction(app, {
      title: t("command.offload"),
      message: t("offload.confirm", file.path),
      confirmLabel: t("offload.confirm.ok"),
      cancelLabel: t("confirm.cancel"),
    });
    if (!go) return;
    progress = new Notice(t("offload.uploading", file.path), 0);
    await offload(deps, file, progress);
  } catch (e) {
    console.warn("[paperless-storage] offload failed", e);
    new Notice(t("offload.failed", errorMessage(e)), 15000);
  } finally {
    progress?.hide();
    busy.delete(key);
  }
}
