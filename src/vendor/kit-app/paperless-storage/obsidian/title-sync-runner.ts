// vendored from obsidian-kit@0.172.0, src/apps/paperless-storage/obsidian/title-sync-runner.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Fuehrt den Befehl "Synchronize document titles" aus: alle .paperless-Stubs im Vault
// lesen, aktuelle Titel vom Server holen, das reine planTitleSync() (core/title-sync.ts)
// entscheiden lassen, dann per app.fileManager.renameFile umbenennen — Obsidian zieht
// darueber alle Links im Vault selbst nach (Spec §3.6).

import { vaultDirname } from "../../../pure/vault-path";
import { Notice, type App, type TFile } from "obsidian";
import { parseStub, serializeStub, uniqueStubPath, StubParseError, type DocumentStub } from "../core/stub";
import { stubBaseName } from "./stub-name";
import { documentMetaRequest, parseDocumentMeta, type PaperlessConfig, type PaperlessDocumentMeta } from "../../../kit/paperless-api";
import { planTitleSync, type RenamePlan, type StubRecord } from "../core/title-sync";
import { isConfigured, PLUGIN_ID, type PaperlessSettings, paperlessConfig } from "../core/settings";
import { PaperlessHttpError } from "../../../kit/paperless-api";
import { t } from "../../../kit/i18n";
import { withTimeout } from "../../../kit/timeout";
import type { ClockPort } from "../../../kit-obsidian/clock";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { startRunSnapshot } from "../../../kit-obsidian/run-snapshot";
import type { Transport } from "./http";
import { PaperlessInsecureError } from "../../../kit/paperless-api";

export interface TitleSyncDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
}

/** Zeilen der Vorschau: so viele aelter->neuer Titel, dann "… und N weitere". */
const PREVIEW_LINES = 8;

/** Was der Server zu den Stubs sagt, und was daraus umzubenennen waere. */
export interface TitleChanges {
  stubs: StubRecord[];
  /** `.paperless`-Dateien, die sich nicht als Stub lesen lassen; sie bleiben liegen (Spec §5). */
  unreadable: string[];
  plans: RenamePlan[];
  /** Verschiedene Dokument-IDs der lesbaren Stubs. */
  documents: number;
  /** IDs, deren Titel der Server genannt hat. */
  checked: number[];
  /** IDs, die der Server nicht kennt (404). */
  missing: number[];
  /** IDs, deren Abfrage anders scheiterte (Netz, Frist der Anfrage, anderer Status, unlesbare Antwort). */
  failed: number[];
  /** Der Server hat den Token abgelehnt (401, 403). */
  authFailed: boolean;
  /** Die Gesamtfrist lief ab, bevor alle Dokumente gefragt waren. */
  timedOut: boolean;
}

/** Gesamtfrist ueber alle Anfragen; ohne sie gilt nur die Frist je Anfrage (Transport). */
export interface TitleDeadline {
  ms: number;
  clock: ClockPort;
}

/** Liest die Stubs, fragt je Dokument den aktuellen Titel und laesst `planTitleSync` entscheiden. Liest nur. Der Befehl der
 *  Oberflaeche und die Vorschau am CLI rufen dieselbe Funktion. */
export async function collectTitleChanges(deps: Pick<TitleSyncDeps, "app" | "transport">, cfg: PaperlessConfig, files: readonly TFile[], deadline?: TitleDeadline): Promise<TitleChanges> {
  const stubs: StubRecord[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    try {
      const stub = parseStub(await deps.app.vault.cachedRead(file));
      stubs.push({ path: file.path, stub });
    } catch (e) {
      if (e instanceof StubParseError) {
        unreadable.push(file.path);
        continue;
      }
      throw e;
    }
  }

  const until = deadline === undefined ? 0 : deadline.clock.now() + deadline.ms;
  const metaById = new Map<number, PaperlessDocumentMeta>();
  const missing = new Set<number>();
  const failed = new Set<number>();
  let authFailed = false;
  let timedOut = false;
  for (const { stub } of stubs) {
    if (metaById.has(stub.id)) continue;
    try {
      let text: string;
      if (deadline === undefined) {
        text = await deps.transport.text(documentMetaRequest(cfg, stub.id));
      } else {
        const left = until - deadline.clock.now();
        const answer = left > 0 ? await withTimeout(deps.transport.text(documentMetaRequest(cfg, stub.id)), left, deadline.clock) : { timedOut: true as const };
        if (answer.timedOut) {
          timedOut = true;
          break;
        }
        text = answer.value;
      }
      metaById.set(stub.id, parseDocumentMeta(text));
      missing.delete(stub.id);
      failed.delete(stub.id);
    } catch (e) {
      // 401/403 (Token abgelehnt) macht das Ergebnis fuer den Nutzer unbrauchbar — das
      // muss sichtbar werden, sonst sieht ein Totalausfall wie "alles aktuell" aus.
      // 404 (Dokument geloescht) bleibt in der Oberflaeche laut Spec §5 still: Stub bleibt liegen, kein
      // Rename-Vorschlag ohne Metadaten. Andere Fehler (z. B. Netzwerkausfall ohne
      // HTTP-Status) bleiben dort ebenfalls still — planTitleSync ueberspringt
      // Stubs ohne Eintrag hier. Die Vorschau am CLI zaehlt beide.
      // Ohne Schalter wird keine Anfrage gebaut: das gilt für alle, der Aufrufer meldet es einmal.
      if (e instanceof PaperlessInsecureError) throw e;
      if (e instanceof PaperlessHttpError && (e.status === 401 || e.status === 403)) authFailed = true;
      if (e instanceof PaperlessHttpError && e.status === 404) missing.add(stub.id);
      else failed.add(stub.id);
    }
  }

  return {
    stubs,
    unreadable,
    plans: planTitleSync(stubs, metaById),
    documents: new Set(stubs.map((s) => s.stub.id)).size,
    checked: [...metaById.keys()],
    missing: [...missing],
    failed: [...failed],
    authFailed,
    timedOut,
  };
}

/** Der Pfad, unter dem ein Stub nach Plan stehen wird: Name aus dem neuen Titel im selben Ordner, frei gegen `existing`
 *  (der eigene alte Pfad zaehlt nicht als belegt). */
export function renameTarget(app: App, plan: RenamePlan, existing: ReadonlySet<string>): string {
  const dir = vaultDirname(plan.path);
  const others = new Set(existing);
  others.delete(plan.path);
  return uniqueStubPath(dir, stubBaseName(app, plan.newTitle), others);
}

/** Die Ziele eines ganzen Plans, in der Reihenfolge, in der `applyPlans` umbenennt: ein frei gewordener Name zaehlt wieder
 *  als frei, ein vergebener als belegt. Liest nur. */
export function plannedRenames(app: App, plans: readonly RenamePlan[]): { from: string; to: string }[] {
  const existing = new Set(app.vault.getFiles().map((f) => f.path));
  return plans.map((plan) => {
    const to = renameTarget(app, plan, existing);
    existing.delete(plan.path);
    existing.add(to);
    return { from: plan.path, to };
  });
}

export async function runTitleSync(deps: TitleSyncDeps): Promise<void> {
  const settings = deps.settings();
  if (!isConfigured(settings)) {
    new Notice(t("notConfigured"));
    return;
  }
  const cfg = paperlessConfig(settings);

  const files = deps.app.vault.getFiles().filter((f) => f.extension === "paperless");
  let changes: TitleChanges;
  try {
    changes = await collectTitleChanges(deps, cfg, files);
  } catch (e) {
    if (!(e instanceof PaperlessInsecureError)) throw e;
    new Notice(t("insecureHttp"));
    return;
  }
  const { stubs, plans, authFailed } = changes;
  const stubByPath = new Map(stubs.map((s) => [s.path, s.stub]));
  let renamed = 0;

  if (plans.length > 0) {
    // Vorschau und Rueckfrage: das Umbenennen aendert Dateinamen und Inhalt, und Obsidian zieht
    // alle Links im Vault nach — das gehoert nicht ohne Frage in einen Befehl.
    const lines = plans.slice(0, PREVIEW_LINES).map((p) => `${stubByPath.get(p.path)?.title ?? p.path} → ${p.newTitle}`);
    if (plans.length > PREVIEW_LINES) lines.push(t("confirm.titles.more", plans.length - PREVIEW_LINES));
    const go = await confirmAction(deps.app, {
      title: t("confirm.titles.title"),
      message: [t("confirm.titles.body", plans.length), ...lines],
      confirmLabel: t("confirm.titles.ok"),
      cancelLabel: t("confirm.cancel"),
      warning: false,
    });
    if (!go) return;
    renamed = await applyPlans(deps, plans, stubByPath);
  }

  new Notice(`Paperless storage: ${t("titlesSynced", renamed)}`);
  if (authFailed) {
    // Eigene Notice statt Vermischen mit der Zusammenfassung — ein abgelehnter Token
    // betrifft potenziell alle Stubs und darf nicht im "0 synchronized" untergehen.
    new Notice(t("invalidToken"));
  }
}

/** Die Dokument-ID, die jetzt in der Datei steht; `null`, wenn sie kein Stub ist. */
async function stubId(app: App, file: TFile): Promise<number | null> {
  try {
    return parseStub(await app.vault.read(file)).id;
  } catch (e) {
    if (e instanceof StubParseError) return null;
    throw e;
  }
}

/** Benennt nach Plan um. Vorher haelt ein Lauf-Schnappschuss (Kit `run-snapshot`) alle bisherigen Inhalte fest; gelingt das
 *  nicht, wirft der Aufruf, bevor etwas veraendert ist. Zurueckgegeben wird die Zahl der umbenannten Stubs. */
async function applyPlans(deps: TitleSyncDeps, plans: RenamePlan[], stubByPath: ReadonlyMap<string, DocumentStub>): Promise<number> {
  const run = await startRunSnapshot(deps.app, { pluginId: PLUGIN_ID, origin: "title-sync" });
  const captured = new Set(plans.map((p) => p.path));
  await run.capture([...captured]);
  new Notice(t("notice.titleBackup", `${deps.app.vault.configDir}/plugins/${PLUGIN_ID}/${run.id}`));
  let renamed = 0;
  try {
    for (const plan of plans) {
      const file = deps.app.vault.getFileByPath(plan.path);
      const oldStub = stubByPath.get(plan.path);
      if (!file || !oldStub) continue;
      // Vor dem Umbenennen lesen: liegt dort inzwischen ein anderes Dokument (oder kein Stub), bekommt es nicht diesen Namen.
      if ((await stubId(deps.app, file)) !== oldStub.id) continue;

      const newPath = renameTarget(deps.app, plan, new Set(deps.app.vault.getFiles().map((f) => f.path)));

      // Ein Ziel, das selbst im Plan stand (der Name wurde im selben Lauf frei), ist schon gesichert: das Rueckholen stellt beide
      // Dateien aus ihrem Vorabstand her; ein Verschieben darauf nimmt das Manifest nicht an.
      if (newPath !== plan.path && !captured.has(newPath)) await run.captureMove(plan.path, newPath);
      await deps.app.fileManager.renameFile(file, newPath);
      const renamedFile = deps.app.vault.getFileByPath(newPath);
      if (renamedFile) {
        // Direkt in die Datei: Eine .paperless-Datei steht nie in einem Editor, und `process` wirft, wenn die Platte sie nicht annimmt.
        // Auf dem Stand beim Schreiben, nicht auf dem vor der Rueckfrage gelesenen Stub. Was kein Stub desselben Dokuments (mehr) ist, bleibt.
        await deps.app.vault.process(renamedFile, (data) => {
          let current: DocumentStub;
          try {
            current = parseStub(data);
          } catch {
            return data;
          }
          return current.id === oldStub.id ? serializeStub({ ...current, title: plan.newTitle }) : data;
        });
      }
      renamed++;
    }
  } finally {
    // Auch nach einem Abbruch: das Manifest nennt, was der Lauf hinterlassen hat. Ein Fehler hier darf den eigentlichen nicht verdecken.
    await run.finish().catch((e: unknown) => console.warn("[paperless-storage] snapshot could not be finalised", e));
  }
  return renamed;
}
