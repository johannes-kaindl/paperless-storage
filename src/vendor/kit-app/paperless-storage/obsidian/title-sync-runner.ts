// vendored from obsidian-kit@0.117.0, src/apps/paperless-storage/obsidian/title-sync-runner.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Fuehrt den Befehl "Synchronize document titles" aus: alle .paperless-Stubs im Vault
// lesen, aktuelle Titel vom Server holen, das reine planTitleSync() (core/title-sync.ts)
// entscheiden lassen, dann per app.fileManager.renameFile umbenennen — Obsidian zieht
// darueber alle Links im Vault selbst nach (Spec §3.6).

import { Notice, type App } from "obsidian";
import { parseStub, serializeStub, uniqueStubPath, StubParseError, type DocumentStub } from "../core/stub";
import { stubBaseName } from "./stub-name";
import { documentMetaRequest, parseDocumentMeta, type DocumentMeta } from "../core/paperless-api";
import { planTitleSync, type RenamePlan, type StubRecord } from "../core/title-sync";
import { isConfigured, PLUGIN_ID, type PaperlessSettings } from "../core/settings";
import { PaperlessHttpError } from "../core/errors";
import { t } from "../../../kit/i18n";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { startRunSnapshot } from "../../../kit-obsidian/run-snapshot";
import type { Transport } from "./http";

export interface TitleSyncDeps {
  app: App;
  transport: Transport;
  settings: () => PaperlessSettings;
}

/** Zeilen der Vorschau: so viele aelter->neuer Titel, dann "… und N weitere". */
const PREVIEW_LINES = 8;

export async function runTitleSync(deps: TitleSyncDeps): Promise<void> {
  const settings = deps.settings();
  if (!isConfigured(settings)) {
    new Notice(t("notConfigured"));
    return;
  }
  const cfg = { serverUrl: settings.serverUrl, apiToken: settings.apiToken };

  const files = deps.app.vault.getFiles().filter((f) => f.extension === "paperless");
  const stubs: StubRecord[] = [];
  for (const file of files) {
    try {
      const stub = parseStub(await deps.app.vault.cachedRead(file));
      stubs.push({ path: file.path, stub });
    } catch (e) {
      if (e instanceof StubParseError) continue; // kaputte Stubs bleiben liegen (Spec §5)
      throw e;
    }
  }

  const metaById = new Map<number, DocumentMeta>();
  let authFailed = false;
  for (const { stub } of stubs) {
    if (metaById.has(stub.id)) continue;
    try {
      const meta = parseDocumentMeta(await deps.transport.text(documentMetaRequest(cfg, stub.id)));
      metaById.set(stub.id, meta);
    } catch (e) {
      // 401/403 (Token abgelehnt) macht das Ergebnis fuer den Nutzer unbrauchbar — das
      // muss sichtbar werden, sonst sieht ein Totalausfall wie "alles aktuell" aus.
      // 404 (Dokument geloescht) bleibt laut Spec §5 still: Stub bleibt liegen, kein
      // Rename-Vorschlag ohne Metadaten. Andere Fehler (z. B. Netzwerkausfall ohne
      // HTTP-Status) landen ebenfalls im stillen Zweig — planTitleSync ueberspringt
      // Stubs ohne Eintrag hier.
      if (e instanceof PaperlessHttpError && (e.status === 401 || e.status === 403)) {
        authFailed = true;
      }
    }
  }

  const plans = planTitleSync(stubs, metaById);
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

/** Benennt nach Plan um. Vorher haelt ein Lauf-Schnappschuss (Kit `run-snapshot`) alle bisherigen Inhalte fest; gelingt das
 *  nicht, wirft der Aufruf, bevor etwas veraendert ist. Zurueckgegeben wird die Zahl der umbenannten Stubs. */
async function applyPlans(deps: TitleSyncDeps, plans: RenamePlan[], stubByPath: ReadonlyMap<string, DocumentStub>): Promise<number> {
  const run = await startRunSnapshot(deps.app, { pluginId: PLUGIN_ID, origin: "title-sync" });
  const captured = new Set(plans.map((p) => p.path));
  await run.capture([...captured]);
  new Notice(t("notice.titleBackup", `${deps.app.vault.configDir}/plugins/${PLUGIN_ID}/snapshots/by-run/${run.id}`));
  let renamed = 0;
  try {
    for (const plan of plans) {
      const file = deps.app.vault.getFileByPath(plan.path);
      const oldStub = stubByPath.get(plan.path);
      if (!file || !oldStub) continue;

      const dir = plan.path.includes("/") ? plan.path.slice(0, plan.path.lastIndexOf("/")) : "";
      const base = stubBaseName(deps.app, plan.newTitle);
      const existingPaths = new Set(
        deps.app.vault.getFiles().map((f) => f.path).filter((p) => p !== plan.path),
      );
      const newPath = uniqueStubPath(dir, base, existingPaths);

      // Ein Ziel, das selbst im Plan stand (der Name wurde im selben Lauf frei), ist schon gesichert: das Rueckholen stellt beide
      // Dateien aus ihrem Vorabstand her; ein Verschieben darauf nimmt das Manifest nicht an.
      if (newPath !== plan.path && !captured.has(newPath)) await run.captureMove(plan.path, newPath);
      await deps.app.fileManager.renameFile(file, newPath);
      const renamedFile = deps.app.vault.getFileByPath(newPath);
      if (renamedFile) {
        await deps.app.vault.modify(renamedFile, serializeStub({ ...oldStub, title: plan.newTitle }));
      }
      renamed++;
    }
  } finally {
    // Auch nach einem Abbruch: das Manifest nennt, was der Lauf hinterlassen hat. Ein Fehler hier darf den eigentlichen nicht verdecken.
    await run.finish().catch((e: unknown) => console.warn("[paperless-storage] snapshot could not be finalised", e));
  }
  return renamed;
}
