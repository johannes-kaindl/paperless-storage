// vendored from obsidian-kit@0.117.1, src/apps/paperless-storage/obsidian/cache-store.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Cache liegt in einem sichtbaren Ordner: Obsidian ignoriert Dot-Ordner vollstaendig,
// darin liegende Dateien sind keine TFile und fuer den nativen PDF-Viewer unsichtbar.

import { normalizePath, TFile, type App } from "obsidian";
import { foldCase } from "../../../kit/fold-case";
import { isInFolder } from "../../../kit/folder-scope";
import { isRecord } from "../../../kit/is-record";
import { normalizeRelPath } from "../../../kit/rel-path";
import { ensureVaultFolder } from "../../../kit-obsidian/vault-folder";

/** Ergebnis von `clear()`: geloescht, oder nichts, weil der eingestellte Ordner so nicht im Vault steht.
 *  `existing` nennt Ordner, die sich nur in der Gross-/Kleinschreibung unterscheiden. */
export type ClearResult = { ok: true; removed: number } | { ok: false; folder: string; existing: string[] };

export class CacheStore {
  constructor(
    private readonly app: App,
    private readonly folder: () => string,
  ) {}

  /** Die Datei am Pfad. Fehlt der Ordner in der eingestellten Schreibung und steht er in anderer Gross-/Kleinschreibung
   *  auf der Platte, wird dorthin geschrieben (`ensureVaultFolder` nimmt den vorhandenen Ordner) — dann findet auch das
   *  Lesen sie. Steht der eingestellte Ordner da, gilt nur er: ein gleichnamiger daneben (case-sensitives Dateisystem)
   *  wird weder gelesen noch ueberschrieben. */
  file(path: string): TFile | null {
    const normalized = normalizePath(path);
    const exact = this.app.vault.getFileByPath(normalized);
    if (exact) return exact;
    const slash = normalized.lastIndexOf("/");
    if (slash > 0 && this.app.vault.getFolderByPath(normalized.slice(0, slash))) return null;
    const wanted = foldCase(normalized);
    return this.app.vault.getFiles().find((f) => foldCase(f.path) === wanted) ?? null;
  }

  has(path: string): boolean {
    return this.file(path) !== null;
  }

  async store(path: string, bytes: ArrayBuffer): Promise<TFile> {
    const existing = this.file(path);
    if (existing) {
      await this.app.vault.modifyBinary(existing, bytes);
      return existing;
    }
    return await this.app.vault.createBinary(await this.prepare(path), bytes);
  }

  /** Sidecar neben dem Cache-PDF (`<id>.json`): haelt die Pruefsumme, mit der das PDF geladen wurde.
   *  Der Stub bleibt unveraendert — er ist die Datei, die der Nutzer synchronisiert und verlinkt. */
  private sidecarPath(pdfPath: string): string {
    return normalizePath(pdfPath).replace(/\.pdf$/i, ".json");
  }

  /** Die Pruefsumme, mit der das gecachte PDF geladen wurde; `undefined`, wenn keine bekannt ist
   *  (Cache aus einer Version vor dem Sidecar, oder eine unlesbare Datei). */
  async readChecksum(pdfPath: string): Promise<string | undefined> {
    const file = this.file(this.sidecarPath(pdfPath));
    if (!file) return undefined;
    try {
      const parsed: unknown = JSON.parse(await this.app.vault.read(file));
      const value = isRecord(parsed) ? parsed["checksum"] : undefined;
      return typeof value === "string" && value !== "" ? value : undefined;
    } catch {
      return undefined;
    }
  }

  async writeChecksum(pdfPath: string, checksum: string): Promise<void> {
    const path = this.sidecarPath(pdfPath);
    const text = JSON.stringify({ checksum }) + "\n";
    const existing = this.file(path);
    if (existing) await this.app.vault.modify(existing, text);
    else await this.app.vault.create(await this.prepare(path), text);
  }

  /** Loescht alle gecachten Dateien samt Pruefsummen-Sidecars, NUR im eingestellten Ordner in genau dieser Schreibung.
   *  `removed` zaehlt die PDFs. Fehlt der Ordner, wird nichts geloescht (kein Rueckfall auf eine andere Schreibung: der
   *  anders geschriebene Ordner kann dem Nutzer gehoeren). */
  async clear(): Promise<ClearResult> {
    // Der Ordner aus der Einstellung wird VOR dem Aufruf getrimmt (Kit folder-scope: kein Trimmen von Leerraum). Ein leerer Name
    // ist nicht „der ganze Vault“ — `clear()` raeumte sonst jede PDF und jede JSON-Datei weg. `isInFolder` (Standard: ganze
    // Segmente, alle Tiefen, der Ordner selbst nicht, leerer Ordner enthaelt nichts, Gross-/Kleinschreibung zaehlt) vergleicht
    // in Normalform C und kennt `./`, `/` am Anfang und Ende; der Vergleich per `startsWith(dir + "/")` kannte nichts davon.
    const dir = this.folder().trim();
    const victims = this.app.vault
      .getFiles()
      .filter((f) => isInFolder(f.path, dir) && (f.extension === "pdf" || f.extension === "json"));
    if (victims.length === 0) {
      const rel = normalizeRelPath(dir, { absolute: "strip", allowEmpty: true });
      const wanted = rel.ok ? normalizePath(rel.path) : "";
      if (rel.ok && rel.path !== "" && !this.app.vault.getFolderByPath(wanted)) {
        const folded = foldCase(wanted);
        const existing = this.app.vault.getAllFolders().map((f) => f.path).filter((p) => foldCase(p) === folded);
        return { ok: false, folder: wanted, existing };
      }
    }
    // `fileManager.trashFile` respektiert die Papierkorb-Einstellung des Nutzers, anders als `vault.delete`.
    for (const f of victims) await this.app.fileManager.trashFile(f);
    return { ok: true, removed: victims.filter((f) => f.extension === "pdf").length };
  }

  /** Legt den Ordner der Datei samt Eltern an (Kit `ensureVaultFolder`) und gibt den Pfad in der Schreibung
   *  zurueck, die auf der Platte steht. Wirft, wenn der Ordner nicht anzulegen ist. */
  private async prepare(filePath: string): Promise<string> {
    const normalized = normalizePath(filePath);
    const slash = normalized.lastIndexOf("/");
    if (slash < 0) return normalized;
    const folder = await ensureVaultFolder(this.app, normalized.slice(0, slash));
    if (!folder.ok) throw new Error(folder.message);
    const name = normalized.slice(slash + 1);
    return folder.path === "" ? name : `${folder.path}/${name}`;
  }
}
