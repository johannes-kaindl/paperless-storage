import { describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { CacheStore } from "../../src/obsidian/cache-store";

type FileCtor = new (path: string) => TFile;
const MockFile = TFile as unknown as FileCtor;

function vaultDouble(initial: Record<string, string> = {}, folder = "cache") {
  const texts = new Map(Object.entries(initial));
  const files = new Map<string, TFile>();
  const mk = (p: string) => {
    const f = new MockFile(p) as TFile & { extension: string };
    (f as { extension: string }).extension = p.slice(p.lastIndexOf(".") + 1);
    files.set(p, f);
    return f;
  };
  for (const p of texts.keys()) mk(p);
  const dirs = new Set<string>();
  for (const p of texts.keys()) if (p.includes("/")) dirs.add(p.slice(0, p.lastIndexOf("/")));
  const children = (parent: string, all: Iterable<string>) => {
    const prefix = parent === "/" ? "" : `${parent}/`;
    return [...all].filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"));
  };
  const vault = {
    configDir: ".obsidian",
    getAbstractFileByPath: (p: string) => files.get(p) ?? null,
    getFileByPath: (p: string) => files.get(p) ?? null,
    getFolderByPath: (p: string) => (dirs.has(p) ? { path: p } : null),
    getFiles: () => [...files.values()],
    getAllFolders: () => [...dirs].map((path) => ({ path })),
    read: (f: TFile) => Promise.resolve(texts.get(f.path) ?? ""),
    create: (p: string, text: string) => { texts.set(p, text); return Promise.resolve(mk(p)); },
    modify: (f: TFile, text: string) => { texts.set(f.path, text); return Promise.resolve(); },
    createBinary: (p: string) => { texts.set(p, "bin"); return Promise.resolve(mk(p)); },
    modifyBinary: (f: TFile) => { texts.set(f.path, "bin2"); return Promise.resolve(); },
    createFolder: (p: string) => { dirs.add(p); return Promise.resolve(); },
    adapter: {
      exists: (p: string) => Promise.resolve(dirs.has(p) || files.has(p)),
      stat: (p: string) => Promise.resolve(dirs.has(p) ? { type: "folder" } : files.has(p) ? { type: "file" } : null),
      list: (p: string) => Promise.resolve({ folders: children(p, dirs), files: children(p, files.keys()) }),
      mkdir: (p: string) => { dirs.add(p); return Promise.resolve(); },
    },
  };
  const trash = vi.fn((f: TFile) => { files.delete(f.path); texts.delete(f.path); return Promise.resolve(); });
  const app = { vault, fileManager: { trashFile: trash } };
  return { store: new CacheStore(app as never, () => folder), texts, dirs, trash, mk };
}

describe("CacheStore — Pruefsummen-Sidecar", () => {
  it("schreibt <id>.json neben das PDF und liest die Pruefsumme zurueck", async () => {
    const { store, texts } = vaultDouble();
    await store.writeChecksum("cache/7.pdf", "abc");
    expect(texts.get("cache/7.json")).toBe('{"checksum":"abc"}\n');
    expect(await store.readChecksum("cache/7.pdf")).toBe("abc");
  });

  it("ueberschreibt eine vorhandene Pruefsumme", async () => {
    const { store } = vaultDouble({ "cache/7.json": '{"checksum":"alt"}' });
    await store.writeChecksum("cache/7.pdf", "neu");
    expect(await store.readChecksum("cache/7.pdf")).toBe("neu");
  });

  it("unterscheidet Original und Archiv (eigene Dateien)", async () => {
    const { store, texts } = vaultDouble();
    await store.writeChecksum("cache/7-original.pdf", "o");
    expect(texts.has("cache/7-original.json")).toBe(true);
    expect(await store.readChecksum("cache/7.pdf")).toBeUndefined();
  });

  it("liefert undefined ohne Sidecar und bei kaputtem Inhalt, statt zu werfen", async () => {
    expect(await vaultDouble().store.readChecksum("cache/7.pdf")).toBeUndefined();
    expect(await vaultDouble({ "cache/7.json": "{kaputt" }).store.readChecksum("cache/7.pdf")).toBeUndefined();
    expect(await vaultDouble({ "cache/7.json": '{"checksum":3}' }).store.readChecksum("cache/7.pdf")).toBeUndefined();
  });

  it("clear() entfernt PDFs UND Sidecars, zaehlt aber nur die PDFs", async () => {
    const { store, trash, mk } = vaultDouble({ "cache/7.json": '{"checksum":"a"}', "other/x.json": "{}" });
    mk("cache/7.pdf");
    expect(await store.clear()).toEqual({ ok: true, removed: 1 });
    const gone = trash.mock.calls.map((c) => c[0].path).sort();
    expect(gone).toEqual(["cache/7.json", "cache/7.pdf"]);
  });

  it("clear() trifft nur den Cache-Ordner, nicht einen Ordner mit gleichem Namensanfang (Kit folder-scope)", async () => {
    const { store, trash, mk } = vaultDouble({ "cache-archiv/1.json": "{}", "cache/7.json": "{}" });
    mk("cache-archiv/1.pdf"); mk("cache/7.pdf");
    expect(await store.clear()).toEqual({ ok: true, removed: 1 });
    expect(trash.mock.calls.map((c) => c[0].path).sort()).toEqual(["cache/7.json", "cache/7.pdf"]);
  });

  it("clear() kommt mit Schraegstrich oder Leerraum in der Einstellung zurecht", async () => {
    for (const setting of ["cache/", " cache ", "./cache", "/cache"]) {
      const { store, trash, mk } = vaultDouble({}, setting);
      mk("cache/7.pdf");
      expect(await store.clear(), setting).toEqual({ ok: true, removed: 1 });
      expect(trash).toHaveBeenCalledTimes(1);
    }
  });

  it("clear() mit leerer Einstellung raeumt NICHTS (ein leerer Ordnername ist nicht „der ganze Vault“)", async () => {
    for (const setting of ["", "  ", "/", "."]) {
      const { store, trash, mk } = vaultDouble({}, setting);
      mk("notes/a.pdf"); mk("cache/7.pdf");
      expect(await store.clear(), JSON.stringify(setting)).toEqual({ ok: true, removed: 0 });
      expect(trash).not.toHaveBeenCalled();
    }
  });

  it("clear() vergleicht Umlaute in Normalform C: zerlegte Eingabe trifft den zusammengesetzten Ordner", async () => {
    const { store, trash, mk } = vaultDouble({}, "Ca\u0308che");
    mk("C\u00e4che/7.pdf");
    expect(await store.clear()).toEqual({ ok: true, removed: 1 });
    expect(trash).toHaveBeenCalledTimes(1);
  });
});

describe("CacheStore — Cache-Ordner in anderer Schreibung", () => {
  it("schreibt in den vorhandenen Ordner und findet die Datei unter dem Pfad aus der Einstellung wieder", async () => {
    const { store, texts, dirs } = vaultDouble({ "Cache/alt.pdf": "x" }, "cache");
    const file = await store.store("cache/7.pdf", new ArrayBuffer(1));
    expect(file.path).toBe("Cache/7.pdf");
    expect([...dirs]).toEqual(["Cache"]);
    expect(store.has("cache/7.pdf")).toBe(true);
    await store.writeChecksum("cache/7.pdf", "abc");
    expect(texts.has("Cache/7.json")).toBe(true);
    expect(await store.readChecksum("cache/7.pdf")).toBe("abc");
  });

  // Datenschutz: geloescht wird nur im exakt eingestellten Ordner. Ein Ordner in anderer Schreibung kann dem Nutzer
  // gehoeren (eigene PDFs, JSON); auf Linux koennen sogar beide nebeneinander stehen.
  it("loescht NICHTS in einem Ordner, der nur in anderer Schreibung dasteht, und nennt ihn", async () => {
    const { store, texts, trash } = vaultDouble({ "Cache/1.pdf": "x", "Cache/1.json": "{}" }, "cache");
    expect(await store.clear()).toEqual({ ok: false, folder: "cache", existing: ["Cache"] });
    expect(trash).not.toHaveBeenCalled();
    expect(texts.has("Cache/1.pdf")).toBe(true);
  });

  it("nennt auch den uebergeordneten Ordner in seiner Schreibung", async () => {
    const { store, trash } = vaultDouble({ "A/Cache/1.pdf": "x" }, "./a/cache/");
    expect(await store.clear()).toEqual({ ok: false, folder: "a/cache", existing: ["A/Cache"] });
    expect(trash).not.toHaveBeenCalled();
  });

  it("ohne Ordner in irgendeiner Schreibung: nichts geloescht, keine Namen", async () => {
    const { store, trash } = vaultDouble({ "notes/a.pdf": "x" }, "cache");
    expect(await store.clear()).toEqual({ ok: false, folder: "cache", existing: [] });
    expect(trash).not.toHaveBeenCalled();
  });

  it("der eingestellte Ordner ist da, aber leer: 0 entfernt, kein Hinweis", async () => {
    const { store, dirs } = vaultDouble({ "Cache/1.pdf": "x" }, "cache");
    dirs.add("cache");
    expect(await store.clear()).toEqual({ ok: true, removed: 0 });
  });

  it("stehen beide Schreibungen da, trifft clear() nur die eingestellte", async () => {
    const { store, texts } = vaultDouble({ "Cache/1.pdf": "x", "cache/2.pdf": "y" }, "cache");
    expect(await store.clear()).toEqual({ ok: true, removed: 1 });
    expect(texts.has("Cache/1.pdf")).toBe(true);
  });

  it("steht der eingestellte Ordner da, lesen und schreiben has/store nicht in den anders geschriebenen", async () => {
    const { store, texts, dirs } = vaultDouble({ "Cache/7.pdf": "fremd" }, "cache");
    dirs.add("cache");
    expect(store.has("cache/7.pdf")).toBe(false);
    const file = await store.store("cache/7.pdf", new ArrayBuffer(1));
    expect(file.path).toBe("cache/7.pdf");
    expect(texts.get("Cache/7.pdf")).toBe("fremd");
  });
});
