/**
 * Prüfpunkte 22–24 des GUI-Smoke (`gui-smoke.ts`): Zugang und Serveradresse, gemessen mit lokalen Servern, die mitschreiben.
 * Mitgeschrieben wird nur, **ob** eine Anfrage einen Token und eine PDF trug, nie deren Inhalt. Die Punkte setzen den Zugang
 * über den echten Weg (Schlüsselbund der Test-Instanz) und stellen `data.json`, Gerätezustand und Einträge danach wieder her.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_TOKEN, makePdf, type DemoServer } from "./demo-paperless.js";
import { schliesseEinstellungen, type Cdp } from "../../../tools/obsidian-cdp/cdp.js";

export const PUNKT_22 = "22. Serveradresse von außen geändert: der Token bleibt bei dem Server, für den er eingegeben wurde";
export const PUNKT_23 = "23. „Nach paperless auslagern“ mit Weiterleitung (307) auf einen anderen Server: dort kommt keine PDF an, Fehlermeldung, das Original bleibt";
export const PUNKT_24 = "24. Update von der veröffentlichten Fassung: der gespeicherte Token gilt weiter, Abruf und Auslagern ohne neue Eingabe";

export type ServerPunkt = typeof PUNKT_22 | typeof PUNKT_23 | typeof PUNKT_24;

const ORDNER = "_pls-server";
/** Gerätelokale Schlüssel des Plugins (`<id>-<name>` in `app.loadLocalStorage`). */
const GERAET = ["secrets", "vault-salt", "token-id"];
const DATEIEN = ["main.js", "manifest.json", "styles.css"];
const FEHLERMELDUNG = /could not move|unreachable|redirect/i;

interface Anfrage { methode: string; pfad: string; mitToken: boolean; pdf: boolean }
export interface Mitschrift { url: string; anfragen: Anfrage[]; close(): Promise<void> }

/** Ein Server auf eigenem Port, der jede Anfrage annimmt. Mit `umleitenNach` beantwortet er den Upload mit 307 dorthin. */
export async function startMitschreibServer(umleitenNach?: string): Promise<Mitschrift> {
  const anfragen: Anfrage[] = [];
  const server = createServer((req, res) => {
    const teile: Buffer[] = [];
    req.on("data", (t: Buffer) => teile.push(t));
    req.on("end", () => {
      const pfad = req.url ?? "/";
      anfragen.push({ methode: req.method ?? "", pfad: pfad.split("?")[0]!, mitToken: /^Token \S/.test(req.headers.authorization ?? ""), pdf: Buffer.concat(teile).includes("%PDF") });
      if (umleitenNach && req.method === "POST") { res.writeHead(307, { location: umleitenNach + pfad }).end(); return; }
      res.writeHead(200, { "content-type": "application/json" }).end(req.method === "POST" ? '"00000000-0000-4000-8000-000000000001"' : '{"count":0,"results":[]}');
    });
  });
  await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    anfragen,
    close: () => new Promise((fertig) => { server.closeAllConnections(); server.close(() => fertig()); }),
  };
}

const schlaf = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function warte(bedingung: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const bis = Date.now() + ms;
  for (;;) {
    if (await bedingung()) return true;
    if (Date.now() > bis) return false;
    await schlaf(200);
  }
}

export interface ServerKontext {
  cdp: Cdp;
  pluginId: string;
  /** Plugin-Ordner im Vault der Instanz, absoluter Pfad. */
  pluginDir: string;
  demo: DemoServer;
  /** Ordner mit `main.js`, `manifest.json`, `styles.css` der veröffentlichten Fassung (`VORFASSUNG`). */
  vorfassung: string | undefined;
  record(punkt: ServerPunkt, ok: boolean, detail: string): void;
  unmeasured(punkt: ServerPunkt, grund: string): void;
  skipped(punkt: ServerPunkt, grund: string): void;
}

export async function pruefeServer(k: ServerKontext): Promise<void> {
  const { cdp, pluginId, demo } = k;
  const ID = JSON.stringify(pluginId);
  const app = `app.plugins.plugins[${ID}].controller`;
  const dataFile = join(k.pluginDir, "data.json");
  const vorherDaten = readFileSync(dataFile, "utf8");
  const vorherGeraet = await cdp.evaluate<{ werte: unknown[]; eintraege: string[] }>(`
    return { werte: ${JSON.stringify(GERAET)}.map((n) => app.loadLocalStorage(${ID} + "-" + n)), eintraege: app.secretStorage.listSecrets() };
  `);
  const offen: Mitschrift[] = [];
  const server = async (umleitenNach?: string): Promise<Mitschrift> => {
    const s = await startMitschreibServer(umleitenNach);
    offen.push(s);
    return s;
  };

  const aus = (): Promise<unknown> => cdp.evaluate(`
    app.workspace.detachLeavesOfType("paperless-storage-file");
    await app.workspace.getLeaf(false).setViewState({ type: "empty" });
    await app.plugins.disablePlugin(${ID});
    return true;
  `);
  const ein = (): Promise<unknown> => cdp.evaluate(`
    await app.plugins.loadManifests();
    await app.plugins.enablePlugin(${ID});
    await new Promise((r) => setTimeout(r, 1200));
    document.querySelectorAll(".notice").forEach((n) => n.remove());
    return !!app.plugins.plugins[${ID}];
  `);
  const raeumeVault = (): Promise<unknown> => cdp.evaluate(`
    const dateien = app.vault.getFiles().filter((f) => f.name.startsWith("_pls-server"));
    for (const f of dateien) await app.vault.delete(f, true);
    const ordner = app.vault.getAbstractFileByPath("${ORDNER}");
    if (ordner) await app.vault.delete(ordner, true);
    for (const p of await app.vault.adapter.exists(".trash") ? (await app.vault.adapter.list(".trash")).files : []) {
      if (p.startsWith(".trash/_pls-server")) await app.vault.adapter.remove(p);
    }
    return true;
  `);
  /** Ein Gerät ohne Vorgeschichte: kein Gerätezustand, kein Zugang, frische `data.json`, leerer Cache. Das Plugin ist danach aus. */
  const leer = async (): Promise<void> => {
    await aus();
    await raeumeVault();
    await cdp.evaluate(`
      for (const n of ${JSON.stringify(GERAET)}) app.saveLocalStorage(${ID} + "-" + n, null);
      return true;
    `);
    writeFileSync(dataFile, JSON.stringify({ cacheFolder: `${ORDNER}/`, hideCacheFolder: false }, null, 2));
  };
  /** Adresse und Token so speichern, wie es die Einstellungen tun; `setToken` gibt es in der veröffentlichten Fassung nicht. */
  const anmelden = (url: string): Promise<unknown> => cdp.evaluate(`
    const c = ${app};
    c.settings.serverUrl = ${JSON.stringify(url)};
    await c.saveSettings();
    if (c.setToken) await c.setToken(${JSON.stringify(DEMO_TOKEN)});
    else { c.settings.apiToken = ${JSON.stringify(DEMO_TOKEN)}; await c.saveSettings(); }
    return true;
  `);
  /** Öffnet eine neue `.paperless`-Datei und löst damit den Abruf aus. */
  const oeffne = (docId: number): Promise<unknown> => cdp.evaluate(`
    const pfad = "_pls-server-${docId}.paperless";
    const f = app.vault.getAbstractFileByPath(pfad) ?? await app.vault.create(pfad, JSON.stringify({ id: ${docId}, title: "Smoke ${docId}" }));
    await app.workspace.getLeaf(false).openFile(f);
    return true;
  `);
  const ruftAb = async (docId: number): Promise<boolean> => {
    const vorher = demo.downloads(docId);
    await oeffne(docId);
    return warte(() => demo.downloads(docId) > vorher, 8000);
  };
  const meldungen = (): Promise<string> => cdp.evaluate<string>(`return [...document.querySelectorAll(".notice")].map((n) => n.textContent).join(" | ");`);
  /** Legt PDF und verweisende Notiz an, ruft „Move to paperless“ auf und bestätigt. */
  const lagereAus = (name: string): Promise<boolean> => cdp.evaluate<boolean>(`
    const bytes = Uint8Array.from(atob("${makePdf(["Auslagern", "Server"]).toString("base64")}"), (c) => c.charCodeAt(0));
    const pdf = await app.vault.createBinary("${name}.pdf", bytes.buffer);
    await app.vault.create("${name}.md", "Beleg [[${name}.pdf|Rechnung]]\\n");
    await new Promise((r) => setTimeout(r, 1500));
    document.querySelectorAll(".notice").forEach((n) => n.remove());
    await app.workspace.getLeaf(false).openFile(pdf);
    app.commands.executeCommandById(${ID} + ":offload-document");
    await new Promise((r) => setTimeout(r, 1000));
    const knopf = [...document.querySelectorAll(".modal-container .modal button")].find((b) => /upload|hochladen/i.test(b.textContent ?? ""));
    knopf?.click();
    return !!knopf;
  `);
  const stand = (name: string): Promise<{ pdf: boolean; stub: boolean; notiz: string }> => cdp.evaluate(`
    return { pdf: !!app.vault.getAbstractFileByPath("${name}.pdf"), stub: !!app.vault.getAbstractFileByPath("${name}.paperless"),
      notiz: await app.vault.adapter.read("${name}.md") };
  `);

  try {
    // --- 22. Adresse von außen geändert ------------------------------------
    {
      await leer();
      await ein();
      const fremd = await server();
      await anmelden(demo.url);
      const kontrolle = await ruftAb(102);
      await cdp.evaluate(`await app.workspace.getLeaf(false).setViewState({ type: "empty" }); document.querySelectorAll(".notice").forEach((n) => n.remove()); return true;`);
      // Wie Sync: dieselbe data.json mit anderer Adresse, von außen geschrieben.
      writeFileSync(dataFile, JSON.stringify({ ...(JSON.parse(readFileSync(dataFile, "utf8")) as object), serverUrl: fremd.url }, null, 2));
      const angekommen = (): Promise<boolean> => cdp.evaluate<boolean>(`return ${app}.settings.serverUrl === ${JSON.stringify(fremd.url)};`);
      let weg = "Obsidians Dateiwächter";
      if (!(await warte(angekommen, 6000))) {
        weg = "onExternalSettingsChange vom Treiber gerufen";
        await cdp.evaluate(`await app.plugins.plugins[${ID}].onExternalSettingsChange(); return true;`);
      }
      const gewechselt = await warte(angekommen, 3000);
      await oeffne(103);
      await schlaf(3000);
      // Verbindungstest über die Einstellungen.
      const test = await cdp.evaluate<{ geklickt: boolean; text: string }>(`
        const tab = app.setting.pluginTabs.find((t) => t.id === ${ID} || t.plugin?.manifest?.id === ${ID});
        app.setting.open();
        app.setting.openTabById(${ID});
        const zeile = () => [...(tab.containerEl ?? app.setting.containerEl).querySelectorAll(".setting-item")]
          .find((z) => /test connection/i.test(z.querySelector(".setting-item-name")?.textContent ?? ""));
        for (let i = 0; i < 40 && !zeile(); i++) await new Promise((r) => setTimeout(r, 200));
        const knopf = zeile()?.querySelector("button");
        knopf?.click();
        await new Promise((r) => setTimeout(r, 3000));
        return { geklickt: !!knopf, text: (zeile()?.textContent ?? "").slice(0, 200) };
      `);
      await schliesseEinstellungen(cdp);
      const mitToken = fremd.anfragen.filter((a) => a.mitToken);
      const detail = `Kontrolle Abruf am ersten Server: ${kontrolle} · Wechsel: ${gewechselt} (${weg}) · Test geklickt: ${test.geklickt} (${JSON.stringify(test.text)}) · anderer Server: ${fremd.anfragen.length} Anfragen, davon ${mitToken.length} mit Token${mitToken.length ? ` (${[...new Set(mitToken.map((a) => `${a.methode} ${a.pfad}`))].join(", ")})` : ""} · Meldungen: ${await meldungen()}`;
      if (!kontrolle || !gewechselt || !test.geklickt) k.unmeasured(PUNKT_22, detail);
      else k.record(PUNKT_22, mitToken.length === 0, detail);
    }

    // --- 23. Upload mit Weiterleitung auf einen anderen Server --------------
    {
      await leer();
      await ein();
      const ziel = await server();
      const erster = await server(ziel.url);
      await anmelden(erster.url);
      const bestaetigt = await lagereAus("_pls-server-umleitung");
      await warte(async () => ziel.anfragen.some((a) => a.methode === "POST") || FEHLERMELDUNG.test(await meldungen()), 25000);
      await schlaf(1500);
      const meldung = await meldungen();
      const s = await stand("_pls-server-umleitung");
      const begonnen = erster.anfragen.some((a) => a.methode === "POST" && a.pdf && a.mitToken);
      const pdfDort = ziel.anfragen.filter((a) => a.pdf).length;
      const detail = `bestätigt: ${bestaetigt} · Upload am ersten Server: ${begonnen} · PDF am anderen Server: ${pdfDort} · Original: ${s.pdf} · .paperless: ${s.stub} · Meldung: ${meldung}`;
      if (!bestaetigt || !begonnen) k.unmeasured(PUNKT_23, detail);
      else k.record(PUNKT_23, pdfDort === 0 && FEHLERMELDUNG.test(meldung) && s.pdf && !s.stub && s.notiz.includes("[[_pls-server-umleitung.pdf|Rechnung]]"), detail);
    }

    // --- 24. Update von der veröffentlichten Fassung ------------------------
    if (!k.vorfassung) k.skipped(PUNKT_24, "VORFASSUNG nennt keinen Ordner mit dem Build der veröffentlichten Fassung");
    else {
      const neu = DATEIEN.map((f) => readFileSync(join(k.pluginDir, f)));
      const alt = DATEIEN.map((f) => readFileSync(join(k.vorfassung!, f)));
      const schreibe = (inhalte: Buffer[]): void => DATEIEN.forEach((f, i) => writeFileSync(join(k.pluginDir, f), inhalte[i]!));
      if (alt[0]!.equals(neu[0]!)) k.unmeasured(PUNKT_24, "VORFASSUNG trägt dasselbe main.js wie der gemessene Build");
      else {
        try {
          await leer();
          schreibe(alt);
          await ein();
          await anmelden(demo.url);
          const vorher = await ruftAb(104);
          await aus();
          schreibe(neu);
          await ein();
          const start = await meldungen();
          const gleich = await cdp.evaluate<boolean>(`return ${app}.settings.apiToken === ${JSON.stringify(DEMO_TOKEN)};`);
          const nachher = await ruftAb(105);
          await cdp.evaluate(`await app.workspace.getLeaf(false).setViewState({ type: "empty" }); return true;`);
          const bestaetigt = await lagereAus("_pls-server-update");
          const weg = await warte(async () => !(await stand("_pls-server-update")).pdf, 25000);
          await schlaf(1000);
          const s = await stand("_pls-server-update");
          const detail = `alte Fassung ruft ab: ${vorher} · Token nach dem Update gelesen: ${gleich} · Abruf: ${nachher} · Auslagern bestätigt: ${bestaetigt}, Original weg: ${weg}, .paperless: ${s.stub} · Meldungen beim Start: ${JSON.stringify(start)} · danach: ${await meldungen()}`;
          if (!vorher) k.unmeasured(PUNKT_24, detail);
          else k.record(PUNKT_24, gleich && nachher && bestaetigt && weg && s.stub && s.notiz.includes("[[_pls-server-update.paperless|Rechnung]]") && !/token/i.test(start), detail);
        } finally {
          await aus();
          schreibe(neu);
          await ein();
        }
      }
    }
  } finally {
    await aus();
    await raeumeVault();
    writeFileSync(dataFile, vorherDaten);
    await cdp.evaluate(`
      const werte = ${JSON.stringify(vorherGeraet.werte)};
      ${JSON.stringify(GERAET)}.forEach((n, i) => app.saveLocalStorage(${ID} + "-" + n, werte[i] ?? null));
      const vorher = new Set(${JSON.stringify(vorherGeraet.eintraege)});
      for (const id of app.secretStorage.listSecrets().filter((x) => !vorher.has(x))) {
        if (typeof app.secretStorage.deleteSecret === "function") await app.secretStorage.deleteSecret(id);
        else await app.secretStorage.setSecret(id, "");
      }
      return true;
    `);
    await ein();
    for (const s of offen) await s.close();
  }
}
