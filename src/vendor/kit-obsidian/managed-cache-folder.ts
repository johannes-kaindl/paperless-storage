// vendored from obsidian-kit@0.168.0, src/obsidian/managed-cache-folder.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Ein Cache-Ordner im Vault, den ein Plugin verwaltet: Dateien eigener Endungen, je Datei ein Prüfsummen-Sidecar `<stamm>.json`, Leeren nur der eigenen Dateien und nur in den Papierkorb.
// Der Ordner ist sichtbar: Obsidian ignoriert Punkt-Ordner ganz, Dateien darin sind keine `TFile` und für den PDF-Viewer unsichtbar.
// Herkunft: App `paperless-storage` `obsidian/cache-store.ts` (gehoben Welle 48, D42). Unterschiede zur Vorlage, je mit Grund: (1) die Endungen sind Parameter statt fest `pdf`; (2) `store` nimmt nur eigene
// Endungen (ein falscher Pfad überschrieb sonst eine Notiz, und ohne `.pdf` war der Sidecar-Pfad die Datei selbst, `writeChecksum` überschrieb die Daten); (3) `writeChecksum` überschreibt keine fremde
// JSON-Datei gleichen Namens; (4) `clear` nimmt ein `.json` nur, wenn daneben eine eigene Datei gleichen Stamms liegt (Fehler der Vorlage: jedes JSON im eingestellten Ordner ging in den Papierkorb).
import { normalizePath, TFile, type App } from "obsidian";
import { foldCase } from "../kit/fold-case";
import { filesystemPath, isInFolder } from "../kit/folder-scope";
import { isRecord } from "../kit/is-record";
import { normalizeRelPath } from "../kit/rel-path";
import { ensureVaultFolder } from "./vault-folder";

export interface ManagedCacheOptions {
  /** Der eingestellte Ordner, je Aufruf gelesen. */
  folder: () => string;
  /** Endungen der eigenen Datendateien ohne Punkt, klein (`["pdf"]`). `json` ist den Sidecars vorbehalten. */
  extensions: readonly string[];
  /** Welche Dateinamen (mit Endung, ohne Ordner) dem Plugin gehören. Ist es gesetzt, leert `clear` nur Dateien dieses Namens DIREKT im Ordner, nichts in Unterordnern; ein fremdes PDF
   *  im Cache-Ordner bleibt liegen. Ohne Angabe gilt jede Datei der eigenen Endungen in jeder Tiefe (Altverhalten). */
  ownName?: (fileName: string) => boolean;
}

/** Ergebnis von `clear()`: gelöscht (`removed` zählt die Datendateien), oder nichts, weil der eingestellte Ordner so nicht im Vault steht (`existing`: gleichnamige in anderer Groß-/Kleinschreibung). */
export type CacheClearResult = { ok: true; removed: number } | { ok: false; folder: string; existing: string[] };
/** Was `clear()` löschen würde. */
export type CacheClearPlan = { ok: true; victims: TFile[] } | { ok: false; folder: string; existing: string[] };

export class ManagedCacheFolder {
  private readonly extensions: ReadonlySet<string>;

  constructor(private readonly app: App, private readonly options: ManagedCacheOptions) {
    this.extensions = new Set(options.extensions.map((e) => e.toLowerCase()));
    if (this.extensions.size === 0 || this.extensions.has("json")) throw new Error("cache extensions must be non-empty and must not contain json");
  }

  /** Die Datei am Pfad. Fehlt der Ordner in der eingestellten Schreibung und steht er in anderer Groß-/Kleinschreibung auf der Platte, wird dorthin geschrieben (`ensureVaultFolder` nimmt den
   *  vorhandenen Ordner), dann findet auch das Lesen sie. Steht der eingestellte Ordner da, gilt nur er. */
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

  /** Legt die Datei an oder ersetzt ihren Inhalt (Cache-Semantik). Wirft bei fremder Endung und bei einem Pfad außerhalb des Cache-Ordners. */
  async store(path: string, bytes: ArrayBuffer): Promise<TFile> {
    this.assertOwn(path);
    this.assertInside(path);
    const existing = this.file(path);
    if (existing) {
      await this.app.vault.modifyBinary(existing, bytes);
      return existing;
    }
    return await this.app.vault.createBinary(await this.prepare(path), bytes);
  }

  /** Die Prüfsumme, mit der die Datei geladen wurde; `undefined`, wenn keine bekannt ist (kein Sidecar oder unlesbar). */
  async readChecksum(path: string): Promise<string | undefined> {
    const file = this.file(this.sidecarPath(path));
    if (!file) return undefined;
    try {
      const parsed: unknown = JSON.parse(await this.app.vault.read(file));
      const value = isRecord(parsed) ? parsed["checksum"] : undefined;
      return typeof value === "string" && value !== "" ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /** Schreibt den Sidecar. Wirft außerhalb des Cache-Ordners und wenn dort eine fremde Datei liegt (anderes oder unlesbares JSON). Ein leerer oder abgeschnittener eigener Sidecar wird ersetzt. */
  async writeChecksum(path: string, checksum: string): Promise<void> {
    const sidecar = this.sidecarPath(path);
    this.assertInside(path);
    const text = JSON.stringify({ checksum }) + "\n";
    const existing = this.file(sidecar);
    if (!existing) { await this.app.vault.create(await this.prepare(sidecar), text); return; }
    if (isForeignJson(await this.app.vault.read(existing))) throw new Error(`not a checksum file, left unchanged: ${existing.path}`);
    await this.app.vault.modify(existing, text);
  }

  /** Alle eigenen Dateien samt Sidecars, NUR im eingestellten Ordner in genau dieser Schreibung (alle Tiefen; mit `ownName` nur die oberste Ebene und nur Dateien dieses Namens). Fehlt der Ordner, gibt es nichts zu löschen (kein Rückfall auf eine andere Schreibung:
   *  der anders geschriebene Ordner kann dem Nutzer gehören). Ein leerer Ordnername ist nie „der ganze Vault“. */
  async clearPlan(): Promise<CacheClearPlan> {
    const dir = this.options.folder().trim();
    const inside = this.app.vault.getFiles().filter((f) => isInFolder(f.path, dir));
    const own = inside.filter((f) => this.extensions.has(f.extension.toLowerCase()) && this.isOwnName(f.path, dir));
    const stems = new Set(own.map((f) => foldCase(stemOf(f.path))));
    const victims = [...own];
    for (const f of inside) {
      if (f.extension !== "json" || !stems.has(foldCase(stemOf(f.path)))) continue;
      // Unlesbar heißt fremd: liegen lassen.
      try { if (!isForeignJson(await this.app.vault.read(f))) victims.push(f); } catch { /* bleibt */ }
    }
    if (inside.length === 0) {
      const rel = normalizeRelPath(dir, { absolute: "strip", allowEmpty: true });
      const wanted = rel.ok ? normalizePath(rel.path) : "";
      if (rel.ok && rel.path !== "" && !this.app.vault.getFolderByPath(wanted)) {
        const folded = foldCase(wanted);
        const existing = this.app.vault.getAllFolders().map((f) => f.path).filter((p) => foldCase(p) === folded);
        return { ok: false, folder: wanted, existing };
      }
    }
    return { ok: true, victims };
  }

  /** Legt die Dateien eines Plans in den Papierkorb (nach der Einstellung des Nutzers); `onRemoved` meldet jede, die weg ist (für einen Teilabbruch). */
  async remove(victims: readonly TFile[], onRemoved?: (file: TFile) => void): Promise<void> {
    for (const f of victims) {
      await this.app.fileManager.trashFile(f);
      onRemoved?.(f);
    }
  }

  async clear(): Promise<CacheClearResult> {
    const plan = await this.clearPlan();
    if (!plan.ok) return plan;
    await this.remove(plan.victims);
    return { ok: true, removed: plan.victims.filter((f) => f.extension !== "json").length };
  }

  /** Mit `ownName`: nur Dateien dieses Namens, deren Ordner der Cache-Ordner selbst ist (genau ein Segment unter ihm). */
  private isOwnName(path: string, dir: string): boolean {
    const match = this.options.ownName;
    if (match === undefined) return true;
    const base = normalizeRelPath(dir, { absolute: "strip", allowEmpty: true });
    if (!base.ok || base.path === "") return false;
    const parts = path.split("/");
    return parts.length === base.path.split("/").length + 1 && match(parts[parts.length - 1] ?? "");
  }

  private assertOwn(path: string): void {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || !this.extensions.has(name.slice(dot + 1).toLowerCase())) throw new Error(`not a cache file: ${path}`);
  }

  private assertInside(path: string): void {
    const normalized = normalizePath(path);
    // `..` und NUL zuerst: für `isInFolder` liegt ein unlesbarer Pfad in JEDEM Ordner (es bewacht sonst Sperrlisten).
    if (filesystemPath(normalized) === null || !isInFolder(normalized, this.options.folder().trim(), { reading: "filesystem" })) throw new Error(`not inside the cache folder: ${path}`);
  }

  private sidecarPath(path: string): string {
    this.assertOwn(path);
    return `${stemOf(normalizePath(path))}.json`;
  }

  /** Legt den Ordner der Datei samt Eltern an und gibt den Pfad in der Schreibung zurück, die auf der Platte steht. */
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

/** Pfad ohne die letzte Endung. */
function stemOf(path: string): string {
  return path.replace(/\.[^./]*$/, "");
}

/** Anfang jedes eigenen Sidecars. */
const SIDECAR_HEAD = '{"checksum":"';

/** Leer oder ein mitten im Schreiben abgerissener eigener Sidecar. */
function isTornSidecar(text: string): boolean {
  const t = text.trim();
  if (SIDECAR_HEAD.startsWith(t)) return true;
  return t.startsWith(SIDECAR_HEAD) && /^(?:[^"\\]|\\.)*(?:\\|")?$/.test(t.slice(SIDECAR_HEAD.length));
}

function isForeignJson(text: string): boolean {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return !isTornSidecar(text); }
  return !(isRecord(parsed) && typeof parsed["checksum"] === "string" && Object.keys(parsed).length === 1);
}
