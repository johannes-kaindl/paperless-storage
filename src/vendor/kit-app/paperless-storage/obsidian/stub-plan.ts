// vendored from obsidian-kit@0.164.2, src/apps/paperless-storage/obsidian/stub-plan.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Was "Insert document" an Dateien tut, getrennt in Plan und Schreiben: den vorhandenen Stub zur ID nehmen, sonst Pfad und
// Inhalt eines neuen berechnen. Der Suchdialog und `paperless-storage:create-stub` am CLI rufen dieselbe Funktion; das
// Schreiben (`vault.create`) bleibt beim Aufrufer, damit der Probelauf nichts anfassen kann.

import { vaultDirname } from "../../../pure/vault-path";
import type { App, TFile } from "obsidian";
import { parseStub, serializeStub, uniqueStubPath, StubParseError, type DocumentStub } from "../core/stub";
import { stubBaseName } from "./stub-name";

export type StubPlan =
  | { kind: "existing"; file: TFile }
  | { kind: "create"; path: string; content: string };

/** Die erste `.paperless`-Datei im Vault, die fuer diese Dokument-ID steht. */
export async function findStubById(app: App, id: number): Promise<TFile | null> {
  const candidates = app.vault.getFiles().filter((f) => f.extension === "paperless");
  for (const file of candidates) {
    try {
      const stub = parseStub(await app.vault.cachedRead(file));
      if (stub.id === id) return file;
    } catch (e) {
      if (e instanceof StubParseError) continue; // fremde/kaputte .paperless-Datei
      throw e;
    }
  }
  return null;
}

/** Plan fuer den Stub eines Dokuments neben der Notiz `sourcePath`. `nameIfUntitled` benennt die Datei, wenn das Dokument
 *  keinen Titel hat; im Stub steht der Titel so, wie er kam. Liest nur. */
export async function planStub(app: App, doc: DocumentStub, sourcePath: string, nameIfUntitled: string): Promise<StubPlan> {
  const existing = await findStubById(app, doc.id);
  if (existing) return { kind: "existing", file: existing };

  const base = stubBaseName(app, doc.title === "" ? nameIfUntitled : doc.title);
  const dir = vaultDirname(sourcePath);
  const existingPaths = new Set(app.vault.getFiles().map((f) => f.path));
  return { kind: "create", path: uniqueStubPath(dir, base, existingPaths), content: serializeStub({ id: doc.id, title: doc.title }) };
}
