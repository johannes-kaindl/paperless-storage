/**
 * Aufnahmen fuer die Store-Bilder und den README-Clip: dunkel, ohne Seitenleisten, am Desktop und in der Mobil-Emulation.
 * Die README-Bilder bleiben bei `shots.ts`. Vertrag: `docs/images/README.md` § Store listing. Gemeinsame Schritte (dunkel,
 * Fenstermass, Herkunft, Bild samt JSON, Sequenz): `tools/obsidian-cdp/` im Dach.
 *
 * ```bash
 * npm run build && npm run shots -- --setup
 * # Zweitinstanz mit eigenem Profil und Port, Lock holen, Arbeitsbaum committet (Dach: tools/obsidian-cdp/messlauf.sh mit RUNNER=listing)
 * npm run listing -- --port <port> [--only einfuegen,ergebnis-mobil]
 * ```
 *
 * Kein echtes paperless: der Treiber startet `demo-paperless.ts` mit den erfundenen Dokumenten aus
 * `docs/images/fixture/listing/` auf einem freien Port von 127.0.0.1. Kein Motiv darf diese Adresse zeigen. Notizen, Stubs,
 * Cache, `data.json` und das Kernplugin „Command palette“ werden am Ende zurueckgestellt.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argv, cwd, env, exit } from "node:process";

import { type Cdp, attachTo, bereiteInstanzVor, closeExtraLeaves, openExisting, pollUntil, requireVisible } from "../../../tools/obsidian-cdp/cdp.js";
import { mobilAus, mobilEin } from "../../../tools/obsidian-cdp/chat-layout.js";
import { bereichSetzen, dunkelBereit, herkunftAus, nimmMotiv, schriftImPdf, sequenzSchrift, type Herkunft, type Motiv } from "../../../tools/obsidian-cdp/listing.js";
import type { Schritt } from "../../../tools/obsidian-cdp/sequenz.js";
import { aufnehmen, ergebnisSchreiben } from "../../../tools/obsidian-cdp/sequenz-aufnahme.js";
import { capture, type Rect } from "../../../tools/obsidian-cdp/shot.js";
import { DEMO_TOKEN, startDemoServer, textZeilen, type DemoDocument, type DemoKatalog, type DemoSatz, type DemoServer } from "./demo-paperless.js";

const PLUGIN_ID = "paperless-storage";
const REPO_NAME = "paperless-storage";
const OUT_DIR = "out/listing";
const FIXTURE = "docs/images/fixture/listing";
const CACHE = "_paperless-storage";
/** iPhone Pro Max, wie bei den Schwester-Plugins. */
const TELEFON: Rect = { x: 0, y: 0, width: 440, height: 956 };
/** Zoom der Standbilder am Desktop. */
const ZOOM = 1.5;
/** Clip: das Blatt der Notiz; hoeher als 317 CSS-Pixel faellt die Schrift im Clip unter 26 px. */
const SEQUENZ = { name: "einfuegen", breite: 800, hoehe: 316, dichte: 3 };
/**
 * „Default embed height“ waehrend der Sequenz. Ohne feste Hoehe ist der Kasten des PDF-Betrachters so hoch wie die Seite; sein
 * Sprung zu Seite 1 nach dem Laden scrollt dann die Notiz, und Ueberschrift und Satz sind aus dem Bild.
 */
const EINBETT_HOEHE = 185;
/** Satz der Notiz „My bike“ ueber dem Dokument. */
const SATZ = "Serviced in May:";
/** Bis zu diesem Anteil der Seitenhoehe steht Text (`blatt` in dokumente.json: letzte Grundlinie bei 102 von 420). */
const TEXT_BIS = 110 / 420;

const katalog = JSON.parse(readFileSync(join(cwd(), FIXTURE, "dokumente.json"), "utf-8")) as DemoKatalog & { satz: DemoSatz };
const [RECHNUNG, GARANTIE, MIETE] = katalog.documents as [DemoDocument, DemoDocument, DemoDocument];
const stub = (d: DemoDocument): string => `${d.title}.paperless`;
/** Die fette Schlusszeile („Total …“, „Until …“, „Rent …“): an ihr wird gewartet und die Schrift gemessen. */
const kern = (d: DemoDocument): string => textZeilen(d).at(-1) as string;
const NOTIZ = { rechnung: "My bike.md", garantie: "Washing machine.md", miete: "Our flat.md" };
const TEXTNOTIZ = `${GARANTIE.title}.md`;
const DATEIEN = [...Object.values(NOTIZ), ...katalog.documents.map(stub)];
const inhalt = (name: string): string => readFileSync(join(cwd(), FIXTURE, name), "utf-8");

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const q = (wert: unknown): string => JSON.stringify(wert);
const PLUGIN = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
const BLATT = ".workspace-leaf.mod-active";
const TREFFER = ".prompt .suggestion-item";
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

async function warte(cdp: Cdp, ausdruck: string, was: string, ms = 20_000): Promise<void> {
  if ((await pollUntil<boolean>(cdp, `return !!(${ausdruck}) || null;`, ms, 50)) === null) throw new Error(was);
}

// ---------------------------------------------------------------------------
// Vault und Plugin
// ---------------------------------------------------------------------------

async function schreibe(cdp: Cdp, pfad: string, text: string): Promise<void> {
  const steht = await cdp.evaluate<boolean>(`
    const f = app.vault.getAbstractFileByPath(${q(pfad)});
    if (f) await app.vault.modify(f, ${q(text)}); else await app.vault.create(${q(pfad)}, ${q(text)});
    return (await app.vault.adapter.read(${q(pfad)})) === ${q(text)};
  `);
  if (!steht) throw new Error(`${pfad} steht nicht im Vault`);
}

async function loesche(cdp: Cdp, pfade: string[]): Promise<void> {
  await cdp.evaluate(`
    for (const p of ${q(pfade)}) {
      const f = app.vault.getAbstractFileByPath(p);
      if (f) await app.vault.delete(f, true);
      else if (await app.vault.adapter.exists(p)) await app.vault.adapter.remove(p);
    }
    return true;
  `);
}

const cacheDateien = katalog.documents.flatMap((d) => [`${CACHE}/${d.id}.pdf`, `${CACHE}/${d.id}.json`]);

async function leer(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    for (let i = 0; i < 3; i++) { document.querySelector(".modal-container .modal-bg")?.click(); await new Promise((r) => setTimeout(r, 200)); }
    await app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.setViewState({ type: "empty" });
    return true;
  `);
  await closeExtraLeaves(cdp).catch(() => undefined);
}

/** Fixture-Stand: Notizen und Stubs wie im Repo, keine Textnotiz. */
async function zuruecksetzen(cdp: Cdp): Promise<void> {
  await leer(cdp);
  await loesche(cdp, [TEXTNOTIZ]);
  for (const name of DATEIEN) await schreibe(cdp, name, inhalt(name));
  await sleep(500);
}

async function einrichten(cdp: Cdp, server: DemoServer): Promise<void> {
  const fertig = await cdp.evaluate<boolean>(`
    const p = ${PLUGIN};
    Object.assign(p.controller.settings, { serverUrl: ${q(server.url)}, apiToken: ${q(DEMO_TOKEN)}, cacheFolder: ${q(`${CACHE}/`)}, hideCacheFolder: true, fileVersion: "archive", embedHeight: null });
    await p.controller.saveSettings();
    const palette = app.internalPlugins.plugins["command-palette"];
    if (!palette.enabled) await palette.enable();
    return palette.enabled;
  `);
  if (!fertig) throw new Error("Kernplugin „Command palette“ laesst sich nicht einschalten");
}

async function bereit(cdp: Cdp, o: { zoom: number; lesebreite: boolean }): Promise<void> {
  await cdp.evaluate(`
    for (const [k, v] of [["showRibbon", false], ["readableLineLength", ${String(o.lesebreite)}], ["showInlineTitle", false], ["livePreview", true], ["propertiesInDocument", "visible"]]) app.vault.setConfig(k, v);
    return true;
  `);
  await dunkelBereit(cdp, { schriftPx: 16, zoom: o.zoom });
}

const zeigerWeg = (cdp: Cdp): Promise<unknown> => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1, buttons: 0 });

async function ohneAdresse(cdp: Cdp): Promise<void> {
  const da = await cdp.evaluate<boolean>(`return document.body.innerText.includes("127.0.0.1") || [...document.querySelectorAll("input")].some((e) => e.value.includes("127.0.0.1"));`);
  if (da) throw new Error("im Fenster steht die Adresse des Demo-Servers");
}

// ---------------------------------------------------------------------------
// Zustaende
// ---------------------------------------------------------------------------

/** Scrollt die Notiz an den Anfang, wie mit dem Scrollrad. */
async function nachOben(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`document.querySelectorAll(${q(`${BLATT} .markdown-preview-view, ${BLATT} .cm-scroller`)}).forEach((e) => { e.scrollTop = 0; }); return true;`);
  await sleep(400);
}

/**
 * Das PDF ist gezeichnet, traegt `text`, keine Meldung im Embed, und sein Textteil ist im Ausschnitt und im Kasten des Betrachters
 * sichtbar. `zurueck`: die Notiz vorher an den Anfang scrollen (Standbilder; die Sequenz darf gar nicht erst scrollen).
 */
async function pdfSteht(cdp: Cdp, text: string, box: Rect, zurueck = true): Promise<void> {
  const knapp = text.replace(/\s/g, "");
  await warte(cdp, `[...document.querySelectorAll(${q(`${BLATT} .textLayer`)})].some((l) => l.getBoundingClientRect().width > 1 && l.textContent.replace(/\\s/g, "").includes(${q(knapp)}))`, `das PDF mit „${text}“ ist nicht gezeichnet`);
  await sleep(1200);
  if (zurueck) await nachOben(cdp);
  const befund = await cdp.evaluate<string | null>(`
    const blatt = document.querySelector(${q(BLATT)});
    const meldung = blatt.querySelector(".paperless-storage-message");
    if (meldung) return "Meldung im Embed: " + meldung.textContent;
    const seite = [...blatt.querySelectorAll(".page")].find((e) => e.getBoundingClientRect().width > 1);
    if (!seite) return "keine PDF-Seite";
    const r = seite.getBoundingClientRect();
    const kasten = seite.closest(".pdf-viewer-container")?.getBoundingClientRect() ?? r;
    const oben = Math.max(${box.y}, kasten.top);
    const sichtbarBis = Math.min(${box.y + box.height}, kasten.bottom);
    const unten = r.top + r.height * ${TEXT_BIS};
    if (r.left < ${box.x - 1} || r.right > ${box.x + box.width + 1}) return "die Seite ragt seitlich heraus (" + Math.round(r.left) + " bis " + Math.round(r.right) + ")";
    if (r.top < oben - 1 || unten > sichtbarBis + 1) return "der Text der Seite ist nicht ganz sichtbar (Seite ab " + Math.round(r.top) + ", Textende " + Math.round(unten) + ", sichtbar " + Math.round(oben) + " bis " + Math.round(sichtbarBis) + ")";
    return null;
  `);
  if (befund !== null) throw new Error(befund);
}

/** Ueberschrift der Notiz und, wenn genannt, die Zeile `satz` stehen ganz im Ausschnitt. */
async function kopfSteht(cdp: Cdp, box: Rect, satz?: string): Promise<void> {
  const befund = await cdp.evaluate<string | null>(`
    const blatt = document.querySelector(${q(BLATT)});
    const sichtbar = (e) => e && e.getBoundingClientRect().height > 1;
    const im = (e) => { const r = e.getBoundingClientRect(); return r.top >= ${box.y - 1} && r.bottom <= ${box.y + box.height + 1}; };
    const kopf = [...blatt.querySelectorAll(".cm-line.HyperMD-header-1, .markdown-preview-view h1")].find(sichtbar);
    if (!kopf || !im(kopf)) return "die Ueberschrift der Notiz steht nicht im Bild";
    const satz = ${q(satz ?? null)};
    if (satz !== null) {
      const z = [...blatt.querySelectorAll(".cm-line, .markdown-preview-view p")].find((e) => sichtbar(e) && e.textContent === satz);
      if (!z || !im(z)) return "die Zeile „" + satz + "“ steht nicht im Bild";
    }
    return null;
  `);
  if (befund !== null) throw new Error(befund);
}

async function notiz(cdp: Cdp, pfad: string, modus: "preview" | "source"): Promise<void> {
  if (!(await openExisting(cdp, pfad, modus))) throw new Error(`${pfad} liess sich nicht oeffnen`);
  await sleep(600);
}

/** Blatt am Desktop auf feste Masse, am Telefon der ganze Bildschirm. */
async function blatt(cdp: Cdp, mobil: boolean, breite: number, hoehe: number): Promise<Rect> {
  if (!mobil) return bereichSetzen(cdp, breite, hoehe);
  await cdp.evaluate(`app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); return true;`);
  return TELEFON;
}

async function embedBild(cdp: Cdp, mobil: boolean, pfad: string, d: DemoDocument, hoehe: number): Promise<Rect> {
  await zuruecksetzen(cdp);
  await notiz(cdp, pfad, "preview");
  const box = await blatt(cdp, mobil, 480, hoehe);
  await pdfSteht(cdp, kern(d), box);
  await kopfSteht(cdp, box);
  return box;
}

/**
 * Die `.paperless`-Datei im ganzen Blatt. Ihr `contentEl` ist nur so hoch wie das Dokument, nicht wie das Blatt; das Fenster wird
 * deshalb vorher auf der leeren Ansicht gesetzt. Der Ausschnitt reicht vom Kopf des `contentEl` (ohne Reiter) bis zum unteren
 * Rand der Seite (ohne den leeren Streifen darunter).
 */
async function ganzesBlatt(cdp: Cdp, mobil: boolean): Promise<Rect> {
  await zuruecksetzen(cdp);
  const vorab = await blatt(cdp, mobil, 480, 420);
  await cdp.evaluate(`await app.workspace.getMostRecentLeaf(app.workspace.rootSplit).openFile(app.vault.getAbstractFileByPath(${q(stub(GARANTIE))})); return true;`);
  await pdfSteht(cdp, kern(GARANTIE), vorab);
  const box = await cdp.evaluate<Rect | null>(`
    const inhalt = app.workspace.activeLeaf.view.contentEl;
    const seite = [...inhalt.querySelectorAll(".page")].find((e) => e.getBoundingClientRect().width > 1);
    if (!seite) return null;
    const r = inhalt.getBoundingClientRect();
    // Der Kasten des Betrachters endet ueber dem Rand des contentEl und kann die Seite beschneiden.
    const kasten = seite.closest(".pdf-viewer-container") ?? seite;
    const unten = Math.min(r.bottom, kasten.getBoundingClientRect().bottom, seite.getBoundingClientRect().bottom);
    return { x: r.x, y: r.y, width: r.width, height: Math.floor(unten - r.y) };
  `);
  if (!box || Math.abs(box.width - vorab.width) > 2 || box.height < 250) throw new Error(`Ganzes Blatt: Ausschnitt ${box ? `${Math.round(box.width)} × ${box.height}` : "ohne Seite"}, erwartet ${Math.round(vorab.width)} breit und mindestens 250 hoch`);
  await pdfSteht(cdp, kern(GARANTIE), box);
  return box;
}

/** „Get text as note“ auf der offenen `.paperless`-Datei; Eigenschaften eingeklappt, im Bild steht nur der Textblock. */
async function textNotiz(cdp: Cdp, mobil: boolean): Promise<Rect> {
  await ganzesBlatt(cdp, mobil);
  await cdp.evaluate(`app.commands.executeCommandById(${q(`${PLUGIN_ID}:fetch-text-note`)}); return true;`);
  await warte(cdp, `app.workspace.getActiveFile()?.path === ${q(TEXTNOTIZ)}`, "die Textnotiz wurde nicht angelegt oder nicht geoeffnet");
  const text = await cdp.evaluate<string>(`return app.vault.adapter.read(${q(TEXTNOTIZ)});`);
  const fehlt = textZeilen(GARANTIE).filter((z) => !text.includes(z));
  if (fehlt.length > 0) throw new Error(`in der Textnotiz fehlt: ${fehlt.join(" | ")}`);
  await notiz(cdp, TEXTNOTIZ, "preview");
  const box = await blatt(cdp, mobil, 480, 420);
  await warte(cdp, `document.querySelector(${q(`${BLATT} .markdown-preview-view .metadata-properties-heading`)})`, "Kopf der Eigenschaften fehlt");
  await cdp.evaluate(`
    const c = document.querySelector(${q(`${BLATT} .markdown-preview-view .metadata-container`)});
    if (!c.classList.contains("is-collapsed")) c.querySelector(".metadata-properties-heading").click();
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
  await warte(cdp, `document.querySelector(${q(`${BLATT} .markdown-preview-view pre:not(.frontmatter) code`)})?.textContent.includes(${q(kern(GARANTIE))})`, "der Textblock zeigt den Text nicht");
  const technik = await cdp.evaluate<boolean>(`return /paperless-(text-hash|source)/.test(document.querySelector(${q(`${BLATT} .markdown-preview-view`)}).innerText);`);
  if (technik) throw new Error("die Eigenschaften mit Adresse und Pruefsumme sind sichtbar");
  return box;
}

/** Cursor ans Ende der Notiz, wie nach einem Klick dorthin. */
async function cursorAnsEnde(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const e = app.workspace.activeEditor.editor;
    e.focus();
    e.setCursor({ line: e.lineCount() - 1, ch: e.getLine(e.lineCount() - 1).length });
    return true;
  `);
  await sleep(300);
}

async function suche(cdp: Cdp, mobil: boolean): Promise<Rect> {
  await zuruecksetzen(cdp);
  await notiz(cdp, NOTIZ.rechnung, "source");
  const box = await blatt(cdp, mobil, 420, 540);
  // Erst das PDF der Notiz abwarten: sein spaeter Sprung zu Seite 1 wuerde das Bild sonst nachtraeglich scrollen.
  await pdfSteht(cdp, kern(RECHNUNG), box);
  await cursorAnsEnde(cdp);
  await cdp.evaluate(`app.commands.executeCommandById(${q(`${PLUGIN_ID}:insert-document`)}); return true;`);
  await warte(cdp, `document.querySelector(".prompt-input")`, "Suchfenster kam nicht");
  await cdp.send("Input.insertText", { text: "2026" });
  await warte(cdp, `document.querySelectorAll(${q(TREFFER)}).length === ${katalog.documents.length}`, "die Suche zeigt nicht alle Dokumente");
  await nachOben(cdp);
  return box;
}

async function quellzeile(cdp: Cdp, mobil: boolean): Promise<Rect> {
  await zuruecksetzen(cdp);
  await cdp.evaluate(`app.vault.setConfig("livePreview", false); return true;`);
  await notiz(cdp, NOTIZ.garantie, "source");
  const box = await blatt(cdp, mobil, 420, 420);
  await cdp.evaluate("document.activeElement?.blur?.(); return true;");
  await warte(cdp, `[...document.querySelectorAll(${q(`${BLATT} .cm-line`)})].some((e) => e.textContent === ${q(`![[${stub(GARANTIE)}]]`)})`, "die Zeile mit dem Embed steht nicht im Quelltext");
  return box;
}

const zeilenSchrift = (cdp: Cdp): Promise<number> => cdp.evaluate<number>(`
  return parseFloat(getComputedStyle([...document.querySelectorAll(${q(`${BLATT} .cm-line`)})].find((e) => e.textContent.startsWith("![["))).fontSize);
`);

interface Vorlage {
  name: string;
  nur?: "desktop" | "mobil";
  hauptstelle: string;
  schrift?: (cdp: Cdp) => Promise<number>;
  lauf: (cdp: Cdp, mobil: boolean) => Promise<Rect>;
}

const pdfSchrift = (d: DemoDocument) => (cdp: Cdp): Promise<number> => schriftImPdf(cdp, kern(d).split(" ")[0]!);
const kachel = (name: string, pfad: string, d: DemoDocument): Vorlage => ({ name, hauptstelle: ".textLayer", schrift: pdfSchrift(d), lauf: (c, m) => embedBild(c, m, pfad, d, 420) });

const VORLAGEN: Vorlage[] = [
  { name: "ergebnis", hauptstelle: ".textLayer", schrift: pdfSchrift(RECHNUNG), lauf: (c, m) => embedBild(c, m, NOTIZ.rechnung, RECHNUNG, 540) },
  { name: "vorher", nur: "desktop", hauptstelle: ".textLayer", schrift: pdfSchrift(GARANTIE), lauf: ganzesBlatt },
  { name: "nachher", nur: "desktop", hauptstelle: `${BLATT} .markdown-preview-view pre:not(.frontmatter) code`, lauf: textNotiz },
  { name: "zeile", nur: "mobil", hauptstelle: ".cm-line", schrift: zeilenSchrift, lauf: quellzeile },
  { name: "pdf", nur: "mobil", hauptstelle: ".textLayer", schrift: pdfSchrift(GARANTIE), lauf: (c, m) => embedBild(c, m, NOTIZ.garantie, GARANTIE, 540) },
  { name: "suche", hauptstelle: TREFFER, lauf: suche },
  kachel("kachel-rechnung", NOTIZ.rechnung, RECHNUNG),
  kachel("kachel-garantie", NOTIZ.garantie, GARANTIE),
  kachel("kachel-miete", NOTIZ.miete, MIETE),
];

function motiv(v: Vorlage, mobil: boolean): Motiv<Cdp> {
  return {
    name: mobil ? `${v.name}-mobil` : v.name, mobil, hauptstelle: v.hauptstelle, ...(v.schrift ? { schrift: v.schrift } : {}),
    async run(cdp) {
      await zeigerWeg(cdp);
      const box = await v.lauf(cdp, mobil);
      await zeigerWeg(cdp);
      await sleep(500);
      await ohneAdresse(cdp);
      return box;
    },
  };
}

const MOTIVE: Motiv<Cdp>[] = [
  ...VORLAGEN.filter((v) => v.nur !== "mobil").map((v) => motiv(v, false)),
  ...VORLAGEN.filter((v) => v.nur !== "desktop").map((v) => motiv(v, true)),
];

// ---------------------------------------------------------------------------
// Sequenz
// ---------------------------------------------------------------------------

interface Tor { zu: Promise<void> }

/** Die Einstellung „Default embed height“ (`null` = Vorgabe von Obsidian), wie im Einstellungen-Tab. */
async function einbettHoehe(cdp: Cdp, hoehe: number | null): Promise<void> {
  await cdp.evaluate(`const p = ${PLUGIN}; p.controller.settings.embedHeight = ${String(hoehe)}; await p.controller.saveSettings(); return true;`);
}

/**
 * Notiz mit Cursor → Befehlspalette → „Insert document“ → „bike“ → Treffer → Ladezustand → PDF. Die Notiz ohne Palette ist Bild 0,
 * damit man sieht, wohin das Dokument kommt.
 * Die Wartezeit wird vorher in einem eigenen Durchgang ohne Halt gemessen (`herkunft.wartezeit_ms`); in der Aufnahme haelt
 * der Demo-Server die Datei zurueck, bis das Bild mit „Loading document…“ gemacht ist.
 */
async function sequenz(cdp: Cdp, tor: Tor, herkunft: Herkunft): Promise<string> {
  await zuruecksetzen(cdp);
  await bereit(cdp, { zoom: 1, lesebreite: true });
  const box = await bereichSetzen(cdp, SEQUENZ.breite, SEQUENZ.hoehe);
  const embed = `![[${stub(RECHNUNG)}]]`;

  const anfang = async (): Promise<void> => {
    await leer(cdp);
    await loesche(cdp, [stub(RECHNUNG), ...cacheDateien]);
    await schreibe(cdp, NOTIZ.rechnung, `# My bike\n${SATZ}\n`);
    await notiz(cdp, NOTIZ.rechnung, "source");
    await cursorAnsEnde(cdp);
    await kopfSteht(cdp, box, SATZ);
  };
  const paletteOeffnen = async (): Promise<void> => {
    await cdp.evaluate(`app.commands.executeCommandById("command-palette:open"); return true;`);
    await warte(cdp, `document.querySelector(".prompt-input")`, "Befehlspalette kam nicht");
    await cdp.send("Input.insertText", { text: "Insert document" });
    await warte(cdp, `document.querySelector(${q(TREFFER)})?.textContent.includes("Insert document")`, "die Palette zeigt „Insert document“ nicht an erster Stelle");
    await sleep(500);
  };

  const klicks: { key: string; x: number; y: number }[] = [];
  const stellen: Record<string, number[]> = {};
  let schriftPx = 0;
  /** Rechteck in Pixeln der Aufnahme, fuer `stelle` in stueck.json. */
  const stelle = async (name: string, selektor: string): Promise<void> => {
    const r = await cdp.evaluate<Rect | null>(`const e = document.querySelector(${q(selektor)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
    if (!r) throw new Error(`Stelle ${name} fehlt`);
    stellen[name] = [r.x - box.x, r.y - box.y, r.width, r.height].map((v) => Math.round(v * SEQUENZ.dichte));
  };
  const klick = async (key: string, selektor: string): Promise<void> => {
    const p = await cdp.evaluate<{ x: number; y: number } | null>(`const e = document.querySelector(${q(selektor)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
    if (!p) throw new Error(`${key}: Klickziel fehlt`);
    klicks.push({ key, x: Number(((p.x - box.x) / box.width).toFixed(4)), y: Number(((p.y - box.y) / box.height).toFixed(4)) });
    const m = { x: p.x, y: p.y, button: "left", clickCount: 1 };
    await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mouseMoved", button: "none" });
    await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mousePressed" });
    await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mouseReleased" });
  };
  const paletteWaehlen = async (): Promise<void> => {
    await klick("Insert document", TREFFER);
    await warte(cdp, `document.querySelector(".prompt-input")?.placeholder.startsWith("Search paperless")`, "das Suchfenster kam nicht");
    await sleep(300);
  };
  const tippen = async (): Promise<void> => {
    await cdp.send("Input.insertText", { text: "bike" });
    await warte(cdp, `document.querySelector(${q(TREFFER)})?.textContent === ${q(RECHNUNG.title)}`, "die Suche nach „bike“ findet die Rechnung nicht");
    await sleep(300);
  };
  const eingesetzt = `app.workspace.activeEditor?.editor?.getValue().includes(${q(embed)})`;

  // Durchgang ohne Halt und ohne Bilder: misst die Wartezeit vom Klick bis zum gezeichneten PDF.
  await einbettHoehe(cdp, EINBETT_HOEHE);
  await anfang();
  await paletteOeffnen();
  await paletteWaehlen();
  await tippen();
  const start = Date.now();
  await klick("Messung", TREFFER);
  await warte(cdp, eingesetzt, "das Embed steht nicht in der Notiz");
  await warte(cdp, `[...document.querySelectorAll(${q(`${BLATT} .textLayer`)})].some((l) => l.textContent.replace(/\\s/g, "").includes("TotalEUR"))`, "das PDF kam nicht");
  const wartezeit_ms = Date.now() - start;
  klicks.length = 0;

  await anfang();
  let oeffnen = (): void => {};
  const schritte: Schritt[] = [
    { key: "Command palette", kind: "key", target: "notiz", halt: 0.6, aktion: paletteOeffnen },
    {
      key: "Insert document", kind: "key", target: "palette", halt: 0.6,
      aktion: async () => { await stelle("palette", TREFFER); await paletteWaehlen(); await stelle("suche-leer", ".prompt"); },
    },
    {
      key: "bike", kind: "key", target: "suchfeld", halt: 0.6,
      aktion: async () => {
        await tippen();
        await stelle("suche", ".prompt");
        schriftPx = await cdp.evaluate<number>(`return parseFloat(getComputedStyle(document.querySelector(${q(TREFFER)})).fontSize);`);
      },
    },
    {
      key: "Treffer", kind: "key", target: "treffer", halt: 0.6,
      aktion: async () => {
        tor.zu = new Promise<void>((r) => { oeffnen = r; });
        await klick("Treffer", TREFFER);
        await warte(cdp, eingesetzt, "das Embed steht nicht in der Notiz");
        await warte(cdp, `document.querySelector(${q(`${BLATT} .paperless-storage-message`)})?.textContent.includes("Loading document")`, "der Ladezustand erschien nicht");
      },
    },
    {
      key: "PDF", kind: "key", target: "notiz", halt: 1,
      aktion: async () => {
        oeffnen();
        await pdfSteht(cdp, kern(RECHNUNG), box, false);
        await kopfSteht(cdp, box, SATZ);
        await stelle("ergebnis", `${BLATT} .internal-embed`);
      },
    },
  ];
  try {
    const dpr = await cdp.evaluate<number>("return window.devicePixelRatio;");
    const herk: Record<string, unknown> = { ...herkunft, license: "AGPL-3.0-or-later", theme: "Standard dunkel (Obsidian)", zoom: 1, inhalt: "erfundene Dokumente, lokaler Demo-Server", klicks, stellen, wartezeit_ms };
    // Bild 0 entsteht sofort. Eine echte Cursorbewegung startet das Blinken neu, dann ist der Cursor darin sichtbar.
    await cdp.evaluate(`
      const e = app.workspace.activeEditor.editor;
      e.focus();
      const ziel = e.getCursor();
      e.setCursor({ line: ziel.line - 1, ch: 0 });
      await new Promise((r) => setTimeout(r, 100));
      e.setCursor(ziel);
      return true;
    `);
    const ergebnis = await aufnehmen(cdp, SEQUENZ.name, schritte, { outDir: join(OUT_DIR, SEQUENZ.name), modus: "schritt", clip: box, scale: SEQUENZ.dichte / dpr, anschlag: 0.1, vorhalt: 0.8, herkunft: herk });
    await ohneAdresse(cdp);
    // Die kleinste Schrift der Sequenz steht in den Treffern.
    const schrift = await sequenzSchrift(cdp, async () => schriftPx, ergebnis.pixel_je_css);
    if (!(await cdp.evaluate<boolean>(`return !!app.vault.getAbstractFileByPath(${q(stub(RECHNUNG))});`))) throw new Error("die .paperless-Datei wurde nicht angelegt");
    return `${ergebnisSchreiben(join(OUT_DIR, SEQUENZ.name), { ...ergebnis, ...schrift })} (Wartezeit ${wartezeit_ms} ms)`;
  } finally {
    oeffnen();
    await einbettHoehe(cdp, null);
  }
}

/** Bild des Zustands, an dem ein Motiv gescheitert ist. */
async function diagnose(cdp: Cdp, name: string): Promise<string> {
  const ordner = env["LISTING_DIAGNOSE"] ?? join(cwd(), OUT_DIR);
  mkdirSync(ordner, { recursive: true });
  const pfad = join(ordner, `fehler-${name}.png`);
  writeFileSync(pfad, await capture(cdp));
  return pfad;
}

async function main(): Promise<void> {
  const namen = [SEQUENZ.name, ...MOTIVE.map((m) => m.name)];
  if (argv.includes("--list")) { console.log(namen.join("\n")); return; }
  const port = Number(flag("--port"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 9222) throw new Error("--port <Port der eigenen Zweitinstanz> ist Pflicht; 9222 ist die regulaere Instanz.");
  const nur = flag("--only")?.split(",");
  const unbekannt = (nur ?? []).filter((n) => !namen.includes(n));
  if (unbekannt.length > 0) throw new Error(`Unbekanntes Motiv ${unbekannt.join(", ")}; bekannt: ${namen.join(", ")}`);
  const dran = namen.filter((n) => !nur || nur.includes(n));

  const haenge = async (): Promise<Cdp> => {
    const c = await attachTo("workspace", port, REPO_NAME);
    if (!c) throw new Error(`Kein Obsidian-Fenster mit dem Vault "${REPO_NAME}" auf Port ${port}.`);
    await requireVisible(c);
    console.log(`Instanz: ${(await bereiteInstanzVor(c, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" })).hinweis}`);
    return c;
  };
  const tor: Tor = { zu: Promise.resolve() };
  const server = await startDemoServer(0, DEMO_TOKEN, { katalog, satz: katalog.satz, vorDatei: () => tor.zu });
  let cdp: Cdp | null = null;
  let fehler = 0;
  let mobil = false;
  let daten: string | null = null;
  let palette = true;
  const DATA = `.obsidian/plugins/${PLUGIN_ID}/data.json`;
  try {
    cdp = await haenge();
    const herkunft = await herkunftAus(cdp, cwd(), PLUGIN_ID);
    daten = await cdp.evaluate<string | null>(`return (await app.vault.adapter.exists(${q(DATA)})) ? app.vault.adapter.read(${q(DATA)}) : null;`);
    palette = await cdp.evaluate<boolean>(`return app.internalPlugins.plugins["command-palette"].enabled;`);
    await einrichten(cdp, server);
    await loesche(cdp, cacheDateien);
    for (const name of dran) {
      try {
        if (name === SEQUENZ.name) {
          console.log(`  ✓ ${await sequenz(cdp, tor, herkunft)}`);
          continue;
        }
        const m = MOTIVE.find((x) => x.name === name) as Motiv<Cdp>;
        if (m.mobil && !mobil) {
          await cdp.evaluate(`window.require("electron").webFrame.setZoomFactor(1); return true;`);
          mobil = true;
          cdp = await mobilEin(cdp, haenge, { dichte: 4, breite: TELEFON.width, hoehe: TELEFON.height });
          await einrichten(cdp, server);
        }
        await leer(cdp);
        await bereit(cdp, { zoom: m.mobil ? 1 : ZOOM, lesebreite: false });
        console.log(`  ✓ ${await nimmMotiv(cdp, m, { outDir: OUT_DIR, dichte: m.mobil ? 4 : 2, herkunft })}`);
      } catch (e) {
        fehler++;
        console.log(`  ✗ ${name}: ${(e as Error).message}`);
        console.log(`      Zustand: ${await diagnose(cdp, name).catch((d: Error) => `kein Bild (${d.message})`)}`);
      }
    }
  } finally {
    tor.zu = Promise.resolve();
    if (cdp) {
      try {
        await leer(cdp);
        await loesche(cdp, [...DATEIEN, TEXTNOTIZ, ...cacheDateien]);
        await cdp.evaluate(`
          const daten = ${q(daten)};
          if (daten === null) await app.vault.adapter.remove(${q(DATA)}).catch(() => undefined); else await app.vault.adapter.write(${q(DATA)}, daten);
          if (!${String(palette)}) await app.internalPlugins.plugins["command-palette"].disable(true);
          return true;
        `);
      } catch (e) {
        fehler++;
        console.log(`  ✗ Vault steht nicht wieder: ${(e as Error).message}`);
      }
      if (mobil) await mobilAus(cdp);
      cdp.close();
    }
    await server.close();
  }
  if (fehler > 0) throw new Error(`${fehler} Motiv(e) offen`);
  console.log("\nJetzt die Bilder ANSEHEN.");
}

main().then(() => exit(0), (e: Error) => { console.error(e.message); exit(1); });
