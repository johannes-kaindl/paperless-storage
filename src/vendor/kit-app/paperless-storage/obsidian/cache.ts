// vendored from obsidian-kit@0.168.0, src/apps/paperless-storage/obsidian/cache.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Cache dieses Plugins: wie Kit `ManagedCacheFolder`, aber „leeren“ und „ablegen“ fassen nur an, was das Plugin nachweislich selbst angelegt hat. Der Dateiname allein (`<id>.pdf`) beweist das nicht:
// ein eigenes `12.pdf` des Nutzers im Cache-Ordner heißt genauso. Nachweis ist die Prüfsummen-Datei `<stamm>.json` daneben, die `render-core` nach jedem Ablegen schreibt (ohne bekannte
// Prüfsumme mit leerem Wert), solange beide Änderungszeiten dicht beieinander liegen (sonst hat jemand das PDF ersetzt). Eine Cache-Datei ohne sie (aus einer früheren Fassung, nie neu geladen) bleibt beim Leeren liegen, und vor dem Überschreiben wird sie unter neuem Namen zur Seite gelegt: beides ist rückholbar.
import type { App, TFile } from "obsidian";
import { ManagedCacheFolder, type CacheClearPlan, type ManagedCacheOptions } from "../../../kit-obsidian/managed-cache-folder";
import { isRecord } from "../../../kit/is-record";
import { foldCase } from "../../../kit/fold-case";

// Endung abschneiden (hier und unten) ohne `splitFileName`: das ließe die Ordner fallen und senkte die Endung ab; gebraucht wird der ganze Pfad in Originalschreibung.
const stem = (path: string): string => foldCase(path.replace(/\.[^./]*$/, ""));

/** So weit dürfen die Änderungszeiten eines eigenen PDF und seiner Prüfsummen-Datei auseinanderliegen (beide werden direkt nacheinander geschrieben). In beide Richtungen: Finder und `cp -p` behalten ein älteres Datum. Setzt ein Sync die Zeiten neu, entsteht höchstens eine Kopie zu viel. */
const REPLACED_AFTER_MS = 5_000;
export const replacedSince = (file: TFile, sidecar: TFile): boolean => Math.abs((file.stat?.mtime ?? 0) - (sidecar.stat?.mtime ?? 0)) > REPLACED_AFTER_MS;

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

export class PaperlessCache extends ManagedCacheFolder {
  constructor(private readonly host: App, options: ManagedCacheOptions, private readonly onSetAside: (from: string, to: string) => void = () => undefined) {
    super(host, options);
  }

  /** Legt die Datei an oder ersetzt sie. Eine vorhandene Datei ohne Nachweis und mit anderem Inhalt wird vorher umbenannt (`<name> (kept).pdf`); geht das nicht, wirft `store`, ohne zu schreiben. */
  override async store(path: string, bytes: ArrayBuffer): Promise<TFile> {
    const existing = this.file(path);
    if (existing && !(await this.isMarked(existing)) && !sameBytes(await this.host.vault.readBinary(existing), bytes)) {
      const from = existing.path;
      const base = from.replace(/\.[^./]*$/, "");
      const ext = from.slice(base.length);
      let to = `${base} (kept)${ext}`;
      // `adapter.exists`: eine Datei, die der Index noch nicht kennt, ließe das Umbenennen sonst jedes Mal scheitern.
      for (let n = 2; this.has(to) || (await this.host.vault.adapter.exists(to)); n++) to = `${base} (kept ${n})${ext}`;
      await this.host.fileManager.renameFile(existing, to);
      this.onSetAside(from, to);
    }
    return super.store(path, bytes);
  }

  /** Ob neben der Datei eine Prüfsummen-Datei liegt. Unlesbar oder fremd heißt nein. */
  private async isMarked(file: TFile): Promise<boolean> {
    const sidecar = this.file(`${file.path.replace(/\.[^./]*$/, "")}.json`);
    if (!sidecar || replacedSince(file, sidecar)) return false;
    try {
      const parsed: unknown = JSON.parse(await this.host.vault.read(sidecar));
      return isRecord(parsed) && typeof parsed["checksum"] === "string" && Object.keys(parsed).length === 1;
    } catch {
      return false;
    }
  }

  override async clearPlan(): Promise<CacheClearPlan> {
    const plan = await super.clearPlan();
    if (!plan.ok) return plan;
    // Die JSON-Dateien im Plan hat das Kit schon geprüft: nur eigene, je neben einem PDF gleichen Stamms.
    const sidecars = new Map(plan.victims.filter((f) => f.extension === "json").map((f) => [stem(f.path), f]));
    const marked = new Set(plan.victims.filter((f) => {
      const sidecar = f.extension === "json" ? undefined : sidecars.get(stem(f.path));
      return sidecar !== undefined && !replacedSince(f, sidecar);
    }).map((f) => stem(f.path)));
    return { ok: true, victims: plan.victims.filter((f) => marked.has(stem(f.path))) };
  }
}
