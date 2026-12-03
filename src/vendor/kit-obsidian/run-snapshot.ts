// vendored from obsidian-kit@0.117.0, src/obsidian/run-snapshot.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Herkunft: obsidian-transmute `src/obsidian/snapshot-io.ts:21` (`writeSnapshot`, `finalizeSnapshot`, `restoreSnapshot`, `rotateSnapshots`; bestes Exemplar), settings-assistant
// `src/obsidian/snapshots.ts:34` (`beginSnapshot` mit `existed`, `pruneSnapshots` mit `protect`, `freeDirName`), vault-crews `src/obsidian/snapshot-store.ts:19` (`capture` je Schreibvorgang,
// `captureMove`, `finalize`, GFS mit `keepNewest`). Divergenz-Lauf 2026-11-25, Task „Schnappschuss je Lauf mit Manifest und Rückholen“, gebaut Welle 39 (kw39c). Der reine Teil (Format,
// Altformate, Hash, Rückhol-Plan) ist code-kit `pure/run-manifest`; hier liegen Ordner, Schreiben, Lesen und Anwenden.
//
// Ein Schnappschuss JE LAUF: Ein Lauf ändert, legt an, löscht oder verschiebt mehrere Dateien, und als Ganzes wird er zurückgeholt. Das Gegenstück zu `file-snapshot`, das einen Stand je
// Datei hält und ausdünnt. Die Stände eines Laufs liegen NICHT in `by-file/`, weil dort die Staffelung je Datei einen Stand löschen kann, auf den ein Manifest noch zeigt.
//
// ── Ablage ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `<configDir>/plugins/<pluginId>/snapshots/by-run/<Stempel>/manifest.json` und `files/<Pfad vor dem Lauf>` (der Vorabstand behält seinen Namen und öffnet im Dateimanager).
// Der Stempel ist UTC mit Millisekunden (`stampedName`). Zwei gleichzeitige Läufe bekommen verschiedene Ordner: Der Name wird vor dem Prüfen reserviert (`reservePath`, synchron),
// danach geprüft und angelegt, ein belegter Name rückt eine Millisekunde weiter. `freeDirName` (settings-assistant, `-2`, `-3`) ist damit unnötig.
//
// ── Zwei Phasen ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. `capture(paths)` VOR der ersten Änderung an einem Pfad: Der Vorabstand wird gesichert, falls die Datei existiert (sonst gilt sie als vom Lauf angelegt), danach wird das
//    Manifest geschrieben (write-ahead). Scheitert das Sichern, wirft `capture`, und der Aufrufer schreibt nichts. Ein Pfad wird nur beim ersten Mal gesichert (first-write-wins).
//    `captureMove(from, to)` VOR dem Umbenennen sichert den Vorabstand von `from` mit.
// 2. `finish()` NACH dem Lauf: Für jeden Pfad wird der Hash dessen nachgetragen, was der Lauf hinterlassen hat (`afterHash`, bei einer gelöschten Datei `afterAbsent`).
// Ohne Argument liest `finish` dafür die Dateien. Mit `finish(left)` sagt der Aufrufer, was sein Lauf hinterlassen hat (`entry.path` → Text, `null`: fehlt): Gelesen wird keine Datei
// des Laufs, und ein nicht genannter Pfad gilt als vom Lauf unverändert (Vorabstand; eine Datei, die es vorher nicht gab, als abwesend). So zählt eine fremde Änderung während des
// Laufs nie als sein Ergebnis (obsidian-transmute und settings-assistant bogen dafür `io.read` um). Schlüssel ohne Eintrag werden übergangen.
// Bricht der Lauf zwischen den Phasen ab, reicht das Manifest der ersten Phase zum Rückholen; seine Einträge sind `unverified` und brauchen die Freigabe des Aufrufers (`force`).
//
// ── Scheitert das Sichern ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Ein Pfad gilt erst als gesichert, wenn das Manifest mit ihm geschrieben ist. Wirft `capture` oder `captureMove`, solange der Lauf noch keinen Eintrag hat, wird sein Ordner
// entfernt, damit kein leerer Lauf in der Liste steht; `finish` tut dann nichts. Sichert derselbe Lauf danach weiter, entsteht der Ordner neu, und wirft, wenn ihn inzwischen
// ein anderer Lauf belegt. Ebenso räumt `startRunSnapshot` ab, wenn schon das erste Manifest nicht zu schreiben ist.
//
// ── Rückholen (`restoreRun`) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Ohne `force` nur Einträge, deren Datei noch genau das enthält, was der Lauf hinterlassen hat. Eine fremde Änderung dazwischen meldet den Pfad (`changed`) und holt ihn nicht zurück.
// Eine angelegte Datei wird gelöscht, eine verschobene zurückgeschoben; eine fremde Datei am Herkunftspfad wird nie überschrieben (`taken`). Entscheidungen: `pure/run-manifest`.
// Mit `dryRun` gibt es nur den Plan, etwa für einen Bestätigungsdialog (vault-crews).
// `only` wählt Einträge aus (`entry.path`): Die übrigen werden weder gelesen noch geplant noch gemeldet; ein Pfad, der nicht im Lauf steht, wird abgelehnt. `only` gibt nichts frei,
// das tut allein `force`. Mit `stopOnError` läuft nach dem ersten Fehler keine Aktion mehr; Einträge, die dadurch nicht (oder nur halb, etwa erst zurückgeschoben) liefen, stehen in
// `skipped`, ein zweiter Aufruf holt sie nach. Ohne `stopOnError` betrifft ein Fehler nur seinen Eintrag. Was je Datei um den Schreibvorgang gehört (ein Plugin aus- und wieder
// einschalten), liegt im `io` des Aufrufers.
//
// ── Altbestand der Träger: nur lesen, nie umschreiben ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `legacy: { format, dir }` liest die Läufe, die ein Träger vor der Umstellung geschrieben hat, an ihrem Ort (`<configDir>/plugins/<pluginId>/<dir>/<Ordner>/manifest.json`):
// transmute `{ format: "transmute", dir: "snapshots" }`, settings-assistant `{ format: "settings-assistant", dir: "snapshots" }`, vault-crews `{ format: "vault-crews", dir: "undo" }`.
// Diese Läufe werden gelistet, zurückgeholt und mit den neuen zusammen ausgedünnt; kein Ordner wird umbenannt und kein Manifest umgeschrieben. Die Zeit eines Laufs steht im Manifest
// (`at`), nicht im Ordnernamen, deshalb werden auch transmute-Ordner von vor 0.14 (Stempel ohne Millisekunden) gelesen. Ein Ordner ohne lesbares Manifest bleibt liegen (unbekannt
// heißt behalten) und wird als `unreadable` gezählt.
//
// ── Ausdünnen (`pruneRuns`, und am Ende von `finish`) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Kit-GFS (`selectGfsRetention`, Vorgabe `DEFAULT_GFS_POLICY`) über alle Läufe des Plugins, neue und alte zusammen. Der jüngste Lauf bleibt immer (`keepNewest`), der eben
// abgeschlossene auch (`protect`). Ein Fehler beim Ausdünnen macht den Lauf nicht ungültig.
//
// ── Schreibwege ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `io` liest und schreibt die Dateien des Laufs (nicht die Schnappschüsse). Die Vorgabe `vaultRunIo(app)` nimmt für Dateien im Vault-Index die Vault-API (`modify`, `create`,
// `fileManager.renameFile` zieht Links nach, `fileManager.trashFile` folgt der Papierkorb-Einstellung) und für Dateien außerhalb des Index (`configDir`) den Adapter.
// settings-assistant gibt eigene Wege mit (Konfig-Dateien und Plugin-Neustart).
// vault-crews nutzt den Baustein noch nicht (Welle 39, Dach-Task „Schnappschuss je Lauf“): Es behandelt `gone` anders, adressiert Läufe über die `runId` seines Orchestrators, und sein
// `SnapshotStore` ist ein Port des obsidian-freien Kerns; `legacy` liest seinen Altbestand schon heute.
//
// Grenzen: Gesichert und verglichen wird Text, keine Binärdatei. Ein Rückholen ist selbst kein Lauf; wer es rückgängig machen will, startet davor einen eigenen Lauf über dieselben Pfade
// (wie settings-assistant mit `origin: "restore:<id>"`).

import type { App, DataAdapter } from "obsidian";
import { TFile } from "obsidian";
import { isValidPluginId } from "../pure/plugin-id";
import { errorMessage } from "../kit/error-message";
import { ensureDir } from "../kit/ensure-dir";
import { DEFAULT_GFS_POLICY, type GfsCalendar, type GfsPolicy, selectGfsRetention, stampedName } from "../kit/rotation";
import {
  type LegacyRunFormat, type RunManifest, type RunRestoreStep, RUN_MANIFEST_VERSION, finishRunManifest, isRestorable, isSafeRunPath, parseRunManifest,
  planRunRestore, readLegacyRunManifest, recordRunMove, serializeRunManifest,
} from "../kit/run-manifest";
import { RUN_TREE } from "./file-snapshot";
import { reservePath } from "./path-reservation";

/** Wie die Dateien eines Laufs gelesen und geschrieben werden. `read` liefert `null`, wenn es die Datei nicht gibt. */
export interface RunSnapshotIo {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

export interface RunLegacy {
  format: LegacyRunFormat;
  /** Ordner unter `<configDir>/plugins/<pluginId>/`, in dem die alten Läufe liegen (`snapshots`, `undo`). */
  dir: string;
}

export interface RunSnapshotOptions {
  pluginId: string;
  legacy?: RunLegacy;
  io?: RunSnapshotIo;
  policy?: GfsPolicy;
  calendar?: GfsCalendar;
}

export interface RunInfo {
  /** Ordner relativ zu `<configDir>/plugins/<pluginId>/`: `snapshots/by-run/<Stempel>` oder ein Ordner des Altbestands. */
  id: string;
  manifest: RunManifest;
  legacy: boolean;
  time: number;
}

export interface RunHandle {
  id: string;
  /** Phase 1 für Pfade, die der Lauf gleich ändert, anlegt oder löscht. Wirft, wenn ein Vorabstand nicht gesichert werden kann; ein Lauf ohne Eintrag verliert dabei seinen Ordner. */
  capture(paths: readonly string[]): Promise<void>;
  /** Phase 1 für ein Umbenennen, VOR `rename`. */
  captureMove(from: string, to: string): Promise<void>;
  /**
   * Phase 2, danach Ausdünnen. `pruneError`: das Ausdünnen scheiterte, der Lauf liegt trotzdem vollständig da.
   * `left`: was der Lauf je `entry.path` hinterlassen hat (`null`: die Datei fehlt); nicht genannte Pfade gelten als unverändert. Ohne `left` werden die Dateien gelesen.
   */
  finish(left?: ReadonlyMap<string, string | null>): Promise<{ dropped: string[]; pruneError?: string }>;
  manifest(): RunManifest;
}

export interface RestoreRunResult {
  steps: RunRestoreStep[];
  /** Pfade (`entry.path`), deren Schritt ausgeführt wurde. */
  restored: string[];
  /** Pfade, deren Schritt nicht lief, mit Entscheidung (`changed`, `unverified`, `gone`, `taken`, `missing`). */
  refused: { path: string; decision: RunRestoreStep["decision"] }[];
  failed: { path: string; message: string }[];
  /** Nur mit `stopOnError`: Pfade, die wegen eines früheren Fehlers nicht oder nur halb liefen. */
  skipped: string[];
}

const pluginDir = (app: App, pluginId: string): string => `${app.vault.configDir}/plugins/${pluginId}`;

function checkOptions(o: RunSnapshotOptions): void {
  if (!isValidPluginId(o.pluginId)) throw new Error(`not a safe plugin id: ${JSON.stringify(o.pluginId)}`);
  if (o.legacy && !isSafeRunPath(o.legacy.dir)) throw new Error(`not a safe legacy dir: ${JSON.stringify(o.legacy.dir)}`);
}

async function exists(adapter: DataAdapter, path: string): Promise<boolean> {
  try { return await adapter.exists(path); } catch { return false; }
}

/** Die Vorgabe für `io`: Vault-API für Dateien im Index, Adapter für alles andere (etwa unter `configDir`). */
export function vaultRunIo(app: App): RunSnapshotIo {
  const adapter = app.vault.adapter;
  const fileAt = (path: string): TFile | null => {
    const f = app.vault.getFileByPath(path);
    return f instanceof TFile ? f : null;
  };
  const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
  return {
    async read(path) {
      const f = fileAt(path);
      if (f) return app.vault.read(f);
      return (await exists(adapter, path)) ? adapter.read(path) : null;
    },
    async write(path, text) {
      const f = fileAt(path);
      if (f) { await app.vault.modify(f, text); return; }
      if (await exists(adapter, path)) { await adapter.write(path, text); return; }
      if (parentOf(path) !== "") await ensureDir(adapter, parentOf(path));
      if (path.startsWith(`${app.vault.configDir}/`)) await adapter.write(path, text);
      else await app.vault.create(path, text);
    },
    async remove(path) {
      const f = fileAt(path);
      if (f) await app.fileManager.trashFile(f);
      else if (await exists(adapter, path)) await adapter.remove(path);
    },
    async rename(from, to) {
      if (parentOf(to) !== "") await ensureDir(adapter, parentOf(to));
      const f = fileAt(from);
      if (f) await app.fileManager.renameFile(f, to);
      else await adapter.rename(from, to);
    },
  };
}

/** Startet einen Lauf: legt den Ordner an (zwei gleichzeitige Aufrufe bekommen verschiedene) und schreibt das leere Manifest. */
export async function startRunSnapshot(
  app: App,
  o: RunSnapshotOptions & { origin: string; meta?: Record<string, unknown>; now?: Date },
): Promise<RunHandle> {
  checkOptions(o);
  const adapter = app.vault.adapter;
  const io = o.io ?? vaultRunIo(app);
  const base = `${pluginDir(app, o.pluginId)}/snapshots/${RUN_TREE}`;
  let time = (o.now ?? new Date()).getTime();
  let dir = "";
  let name = "";
  let manifest: RunManifest = { version: RUN_MANIFEST_VERSION, at: "", origin: o.origin, entries: [] };
  if (o.meta !== undefined) manifest.meta = o.meta;
  const writeManifest = (m: RunManifest): Promise<void> => adapter.write(`${dir}/manifest.json`, serializeRunManifest(m));
  // Ordner und Manifest entstehen zusammen: Scheitert eines, bleibt kein Ordner liegen. Nur unter einer Reservierung von `dir` rufen.
  const lay = async (m: RunManifest): Promise<void> => {
    try {
      await ensureDir(adapter, `${dir}/files`);
      await writeManifest(m);
    } catch (error) {
      await adapter.rmdir(dir, true).catch(() => undefined);
      throw error;
    }
  };
  for (let tries = 0; ; tries++) {
    if (tries >= 1000) throw new Error(`no free run folder under ${base}`);
    name = stampedName(time);
    dir = `${base}/${name}`;
    const release = reservePath(app, dir);
    if (release === null) { time += 1; continue; }
    try {
      // Ein Fehler beim Prüfen bricht ab: „unbekannt“ als „frei“ zu lesen, hieße einen fremden Lauf überschreiben und beim Aufräumen löschen.
      if (await adapter.exists(dir)) { time += 1; continue; }
      manifest = { ...manifest, at: new Date(time).toISOString() };
      await lay(manifest);
      break;
    } finally { release(); }
  }
  const id = `snapshots/${RUN_TREE}/${name}`;
  const known = (path: string): boolean => manifest.entries.some((e) => e.path === path);
  // Ein Lauf ruft capture oft nacheinander und auch gleichzeitig: die Aufrufe laufen in einer Kette, damit kein Manifest ein anderes überschreibt.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p; };

  // Der Stand im Speicher folgt der Platte, nie umgekehrt: Ein Pfad, dessen Manifest nicht geschrieben ist, gilt nicht als gesichert.
  const persist = async (next: RunManifest): Promise<void> => { await writeManifest(next); manifest = next; };

  let removed = false;
  const securing = async (f: () => Promise<void>): Promise<void> => {
    if (removed) {
      const release = reservePath(app, dir);
      if (release === null) throw new Error(`run folder ${dir} was taken meanwhile`);
      try {
        if (await adapter.exists(dir)) throw new Error(`run folder ${dir} was taken meanwhile`);
        await lay(manifest);
        removed = false;
      } finally { release(); }
    }
    try {
      await f();
    } catch (error) {
      if (manifest.entries.length === 0) {
        // Scheitert auch das Entfernen, bleibt der Ordner und der Lauf benutzbar; gemeldet wird der Fehler des Sicherns.
        await adapter.rmdir(dir, true).then(() => { removed = true; }, () => undefined);
      }
      throw error;
    }
  };

  const save = async (path: string): Promise<string | null> => {
    if (!isSafeRunPath(path)) throw new Error(`not a safe path: ${JSON.stringify(path)}`);
    const text = await io.read(path);
    if (text === null) return null;
    const saved = `files/${path}`;
    const target = `${dir}/${saved}`;
    await ensureDir(adapter, target.slice(0, target.lastIndexOf("/")));
    await adapter.write(target, text);
    return saved;
  };

  /** Was der Lauf hinterlassen hat, nach den Angaben des Aufrufers; ein nicht genannter Pfad ist unverändert (ein nicht lesbarer Vorabstand: ohne Nachweis). */
  const leftState = async (left: ReadonlyMap<string, string | null>): Promise<Map<string, string | null>> => {
    const after = new Map<string, string | null>();
    for (const e of manifest.entries) {
      if (left.has(e.path)) after.set(e.path, left.get(e.path) ?? null);
      else if (!e.existed) after.set(e.path, null);
      else if (e.saved !== null) {
        const text = await adapter.read(`${dir}/${e.saved}`).catch(() => null);
        if (text !== null) after.set(e.path, text);
      }
    }
    return after;
  };
  const diskState = async (): Promise<Map<string, string | null>> => {
    const after = new Map<string, string | null>();
    for (const e of manifest.entries) after.set(e.path, await io.read(e.path));
    return after;
  };

  return {
    id,
    manifest: () => manifest,
    capture: (paths) => serial(async () => {
      const fresh = [...new Set(paths)].filter((p) => !known(p));
      if (fresh.length === 0) return;
      await securing(async () => {
        const entries = [];
        for (const path of fresh) {
          const saved = await save(path);
          entries.push({ path, existed: saved !== null, saved, afterHash: null });
        }
        await persist({ ...manifest, entries: [...manifest.entries, ...entries] });
      });
    }),
    captureMove: (from, to) => serial(() => securing(async () => {
      if (!isSafeRunPath(to)) throw new Error(`not a safe path: ${JSON.stringify(to)}`);
      if (known(to)) throw new Error(`a run entry already sits at ${JSON.stringify(to)}; moving onto it is not recorded`);
      const saved = known(from) ? null : await save(from);
      await persist(recordRunMove(manifest, from, to, saved));
    })),
    finish: (left) => serial(async () => {
      if (removed) return { dropped: [] };
      await persist(finishRunManifest(manifest, left === undefined ? await diskState() : await leftState(left)));
      try {
        return { dropped: await pruneRuns(app, { ...o, protect: [id], now: new Date(Math.max(time, Date.now())) }) };
      } catch (error) {
        return { dropped: [], pruneError: errorMessage(error) };
      }
    }),
  };
}

async function folders(adapter: DataAdapter, dir: string): Promise<string[]> {
  if (!(await exists(adapter, dir))) return [];
  return (await adapter.list(dir)).folders.map((f) => f.slice(dir.length + 1));
}

async function readJson(adapter: DataAdapter, path: string): Promise<unknown> {
  try { return JSON.parse(await adapter.read(path)) as unknown; } catch { return undefined; }
}

/** Alle lesbaren Läufe, neueste zuerst; `unreadable` zählt Ordner ohne lesbares Manifest (sie bleiben liegen). */
export async function listRuns(app: App, o: RunSnapshotOptions): Promise<{ runs: RunInfo[]; unreadable: number }> {
  checkOptions(o);
  const adapter = app.vault.adapter;
  const root = pluginDir(app, o.pluginId);
  const runs: RunInfo[] = [];
  let unreadable = 0;
  const add = (id: string, manifest: RunManifest | null, legacy: boolean): void => {
    const time = manifest ? Date.parse(manifest.at) : NaN;
    if (manifest && Number.isFinite(time)) runs.push({ id, manifest, legacy, time });
    else unreadable++;
  };
  const kitDir = `${root}/snapshots/${RUN_TREE}`;
  for (const name of await folders(adapter, kitDir)) {
    add(`snapshots/${RUN_TREE}/${name}`, parseRunManifest(await adapter.read(`${kitDir}/${name}/manifest.json`).catch(() => "")), false);
  }
  if (o.legacy) {
    const legacyDir = `${root}/${o.legacy.dir}`;
    for (const name of await folders(adapter, legacyDir)) {
      if (name === RUN_TREE || name === "by-file") continue;
      add(`${o.legacy.dir}/${name}`, readLegacyRunManifest(o.legacy.format, await readJson(adapter, `${legacyDir}/${name}/manifest.json`)), true);
    }
  }
  runs.sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
  return { runs, unreadable };
}

/** Dünnt alle Läufe des Plugins nach Kit-GFS aus (neue und alte zusammen); der jüngste und `protect` bleiben. Liefert die gelöschten `id`s. */
export async function pruneRuns(
  app: App,
  o: RunSnapshotOptions & { now?: Date; protect?: readonly string[] },
): Promise<string[]> {
  const { runs } = await listRuns(app, o);
  const { drop } = selectGfsRetention(runs.map((r) => ({ name: r.id, time: r.time })), (o.now ?? new Date()).getTime(), {
    policy: o.policy ?? DEFAULT_GFS_POLICY, calendar: o.calendar, keepNewest: true, protect: o.protect ?? [],
  });
  const root = pluginDir(app, o.pluginId);
  for (const id of drop) await app.vault.adapter.rmdir(`${root}/${id}`, true);
  return drop;
}

/**
 * Holt einen Lauf zurück (`id` aus `listRuns`). `only`: nur diese Pfade (`entry.path`). `force`: Pfade, die auch als `changed`, `unverified` oder `gone` zurückgeholt werden dürfen.
 * `stopOnError`: nach dem ersten Fehler läuft keine Aktion mehr (`skipped`).
 */
export async function restoreRun(
  app: App,
  o: RunSnapshotOptions & { id: string; only?: Iterable<string>; force?: Iterable<string>; dryRun?: boolean; stopOnError?: boolean },
): Promise<RestoreRunResult> {
  const { runs } = await listRuns(app, o);
  const run = runs.find((r) => r.id === o.id);
  if (!run) throw new Error(`no readable run ${JSON.stringify(o.id)}`);
  const io = o.io ?? vaultRunIo(app);
  const adapter = app.vault.adapter;
  const dir = `${pluginDir(app, o.pluginId)}/${run.id}`;
  let manifest = run.manifest;
  if (o.only !== undefined) {
    const only = new Set(o.only);
    const unknown = [...only].filter((p) => !run.manifest.entries.some((e) => e.path === p));
    if (unknown.length > 0) throw new Error(`not in run ${run.id}: ${unknown.map((p) => JSON.stringify(p)).join(", ")}`);
    manifest = { ...manifest, entries: manifest.entries.filter((e) => only.has(e.path)) };
  }
  const current: Record<string, string | null> = {};
  const saved: Record<string, string> = {};
  for (const e of manifest.entries) {
    for (const p of [e.path, e.movedFrom]) if (p !== undefined && !(p in current)) current[p] = await io.read(p);
    if (e.saved !== null && !(e.saved in saved)) {
      const text = await adapter.read(`${dir}/${e.saved}`).catch(() => null);
      if (text !== null) saved[e.saved] = text;
    }
  }
  const steps = planRunRestore(manifest, current, saved);
  const force = new Set(o.force ?? []);
  const result: RestoreRunResult = { steps, restored: [], refused: [], failed: [], skipped: [] };
  const todo = steps.filter((s) => {
    if (isRestorable(s, force)) return true;
    if (s.decision !== "done") result.refused.push({ path: s.path, decision: s.decision });
    return false;
  });
  if (o.dryRun === true) return result;
  // Erst alle Züge, dann alle Schreibvorgänge, dann alle Löschungen (`restoreActions`); ein Fehler betrifft nur seinen Eintrag.
  // Der Plan ist eine Momentaufnahme: unmittelbar vor jeder Aktion wird der Stand neu gelesen und mit dem verglichen, was der Plan sah (oder was eine frühere Aktion
  // desselben Eintrags hinterließ). Weicht er ab, unterbleibt die Aktion und der Eintrag steht in `failed`.
  const expected = new Map<string, string | null>(Object.entries(current));
  const still = async (path: string): Promise<void> => {
    const now = await io.read(path);
    if (now !== (expected.get(path) ?? null)) throw new Error(`${path} changed after the restore plan was made`);
  };
  const broken = new Set<string>();
  const ran = new Map<string, number>();
  let halted = false;
  for (const op of ["move", "write", "delete"] as const) {
    for (const step of todo) {
      if (halted) break;
      if (broken.has(step.path)) continue;
      for (const a of step.actions) {
        if (a.op !== op) continue;
        try {
          if (a.op === "move") {
            await still(a.from);
            await still(a.to);
            await io.rename(a.from, a.to);
            expected.set(a.to, expected.get(a.from) ?? null);
            expected.set(a.from, null);
          } else if (a.op === "write") {
            const text = saved[a.saved];
            if (text === undefined) throw new Error(`pre-image ${a.saved} is missing`);
            await still(a.path);
            await io.write(a.path, text);
            expected.set(a.path, text);
          } else {
            await still(a.path);
            await io.remove(a.path);
            expected.set(a.path, null);
          }
          ran.set(step.path, (ran.get(step.path) ?? 0) + 1);
        } catch (error) {
          broken.add(step.path);
          result.failed.push({ path: step.path, message: errorMessage(error) });
          halted = o.stopOnError === true;
          break;
        }
      }
    }
  }
  for (const s of todo) {
    if (!broken.has(s.path)) (ran.get(s.path) === s.actions.length ? result.restored : result.skipped).push(s.path);
  }
  return result;
}
