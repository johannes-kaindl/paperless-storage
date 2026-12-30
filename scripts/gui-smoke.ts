/**
 * GUI-Smoke-Treiber — fährt eine Checkliste gegen ein **laufendes** Obsidian statt von
 * Hand.
 *
 * Warum getrackt (CORE-TEST-02 b): ein Treiber, der nur im Session-Scratchpad liegt,
 * existiert genau einmal und ist beim nächsten Mal wieder Handarbeit.
 *
 * Was er prüft, das die vitest-Tests strukturell nicht können: echtes
 * `embedRegistry`-Verhalten, Obsidians eigenen PDF-Viewer, echte Theme-/Explorer-DOM-
 * Mutationen — die Naht zum Host.
 *
 * ## Vault
 *
 * Läuft seit 2026-08-18 gegen einen eigenen, getrackten Fixture-Vault
 * (`docs/images/fixture/`) statt gegen einen geteilten Arbeits-Vault — der teilt sich
 * mehrere gleichzeitig offene Fenster, und Chromium drosselt jedes nicht fokussierte
 * (CORE-TEST-02). Derselbe Fixture-Vault dient später auch `scripts/shots.ts`
 * (Skill `readme-shots`).
 *
 * Lauf: `tools/obsidian-cdp/messlauf.sh` (Dach, README § Messlauf in einem Aufruf) startet die Zweitinstanz, hält den Lock (`--exclusive focus`, davor, mit `export`)
 * und räumt auf; das Rezept steht nur dort. Für diesen Treiber: `REPO=paperless-storage`.
 *
 * Die Punkte 3–5 und 9–14 brauchen eine Gegenstelle. Ohne weiteres ist das der lokale Demo-Server aus
 * `scripts/demo-paperless.ts` (Port vom Betriebssystem, Dokument 101); er prüft die Naht zum Host, nicht paperless selbst.
 * Die **echte** Instanz kommt aus dem macOS-Schlüsselbund (`--echt`, `scripts/smoke-zugang.ts`) oder aus
 * `PAPERLESS_URL`/`PAPERLESS_TOKEN`. Der Zugang bleibt dabei im Speicher der Instanz: Der Treiber ersetzt für den Lauf
 * `saveSettings`, damit weder `data.json` noch der Schlüsselbund der Test-Instanz ihn zu sehen bekommen (Punkt 14).
 * `--probe-zugang` fährt denselben Weg mit erfundenen Werten: Eintrag im Schlüsselbund anlegen, lesen, gegen einen
 * Demo-Server fahren, Eintrag entfernen (`--ohne-schluesselbund` lässt nur den Eintrag aus). Die Abschlusszeile nennt die Gegenstelle („Demo“/„echt“/„Probe“).
 *
 * ```bash
 * npm run build
 * npm run smoke:gui -- --setup             # baut den Vault aus dem Fixture, ohne Zugangsdaten
 * npm run smoke:gui -- --port <port>       # gegen den Demo-Server
 * # einmal anlegen (fragt das Token verdeckt ab):
 * security add-generic-password -U -s paperless-storage-smoke -a https://… -w
 * npm run smoke:gui -- --port <port> --echt --doc 1
 * ```
 *
 * ⚠️ Chromium drosselt das Rendering nicht-fokussierter Fenster: ohne Sichtbarkeit bleibt die
 * View leer und man debuggt ein Phantom (CORE-TEST-02); `requireVisible` stellt sie her.
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEMO_DOCUMENTS, DEMO_TOKEN, makePdf, startDemoServer, type DemoServer } from "./demo-paperless.js";
import { PUNKT_22, PUNKT_23, PUNKT_24, pruefeServer } from "./smoke-server.js";
import { SCHLUESSELBUND_DIENST, zugangAusSchluesselbund, zugangAusUmgebung, type Security, type Zugang } from "./smoke-zugang.js";
// Die CDP-Brücke liegt seit 2026-08-16 zentral im Dach (tools/obsidian-cdp/) und wird
// importiert, nicht vendored: sie ist plugin-neutral und lief zuvor byte-identisch in
// sechs Repos. Fehlt das Dach (fremder Checkout), bricht esbuild beim Auflösen ab — das
// ist die gewollte Meldung. Was ihr fehlt, wird DORT ergänzt, nicht hier nachgebaut.
import { Cdp, attachTo, beimAbbruch, bereiteInstanzVor, istAbgebrochen, pollUntil, requireVisible, schliesseEinstellungen } from "../../../tools/obsidian-cdp/cdp.js";
import { createBilanz, parseArgs, runDriver, Vorbedingung } from "../../../tools/obsidian-cdp/bilanz.js";
import { buildVault, requireEigenerBuild, stagingVaultDir } from "../../../tools/obsidian-cdp/vault.js";

const PLUGIN_ID = "paperless-storage";
/** npm-Scripts laufen im Repo-Root. */
const REPO_ROOT = process.cwd();
const FIXTURE_DIR = join(REPO_ROOT, "docs/images/fixture");
/** Werden im Vault angelegt und am Ende wieder entfernt (außer mit `--keep`). */
const SMOKE_NOTE = "_pls-gui-smoke.md";
const SMOKE_STUB = "_pls-gui-smoke.paperless";
/** Eigener Cache-Ordner nur fuer den Papierkorb-Check (8.): der Befehl leert den GANZEN
 *  Cache-Ordner. Zeigte der Check auf den echten, raeumte ein Smoke-Lauf in einem
 *  produktiven Vault den kompletten Dokument-Cache ab. */
const SMOKE_CACHE_FOLDER = "_pls-gui-smoke-cache";
const SMOKE_CACHE_FILE = `${SMOKE_CACHE_FOLDER}/7.pdf`;
/** Ordner der Punkte 10–13 (falsches Token, Server weg, Titelabgleich, Suche); wird am Ende ganz entfernt. */
const NETZ_ORDNER = "_pls-gui-smoke-netz";
/** Wie `API_TOKEN_SECRET_ID` der Kit-App. */
const SECRET_ID = "paperless-storage-api-token";

const security: Security = (args) => execFileSync("security", args, { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });

/** Dateien unter `wurzel`, in denen `nadel` im Klartext steht (relative Pfade). */
function dateienMit(wurzel: string, nadel: string, rel = ""): string[] {
  return readdirSync(join(wurzel, rel), { withFileTypes: true }).flatMap((e) => {
    const pfad = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return dateienMit(wurzel, nadel, pfad);
    return e.isFile() && readFileSync(join(wurzel, pfad)).includes(nadel) ? [pfad] : [];
  });
}

// --- Prüfpunkte -------------------------------------------------------------

/** Soll-Liste (Nenner, CORE-TEST-19): ein Punkt, der nie aufgezeichnet wird, zählt als „nichts gemessen“. */
const PUNKTE = [
  "1. Cache-Ordner ausgeblendet bei hideCacheFolder=true",
  "2. Cache-Ordner wieder sichtbar bei hideCacheFolder=false",
  "2b. Kinder des ausgeblendeten Cache-Ordners sind mit ausgeblendet",
  "2c. Blatt haengt am Hauptfenster-Dokument, nicht am Pop-out",
  "3. Embed lädt das PDF (Obsidians PDF-Viewer via embedRegistry)",
  "4. Embed-Höhe bleibt bei 500px, auch nach dem zweiten Viewer-Überschreiben",
  "5. FileView öffnet die .paperless-Datei im ganzen Pane",
  "6. Settings-Tab zeichnet alle definierten Zeilen",
  "6b. Der Schalter „Allow unencrypted on the home network“ erscheint und ist ab Werk aus",
  "9. Geänderte Prüfsumme lädt das Dokument neu, eine unveränderte nicht (Sidecar)",
  "7. API-Token-Zeile ist maskiert (Kit-Geheimnis-Zeile)",
  "7b. Die Hilfe-Zeile steht als erste Zeile im Tab, mit Text-Knopf und Icon-Knopf",
  "8a. Kein liegen gebliebener Smoke-Cache-Ordner aus einem abgebrochenen Vorlauf",
  "8. Cache-Leeren ruft fileManager.trashFile (Papierkorb-Einstellung des Nutzers)",
  "8c. Cache-Leeren: angelegte Dateien (mit Prüfsummen-Datei) weg; fremdes PDF und eigenes 12.pdf ohne Prüfsummen-Datei bleiben",
  "8d. Stub 12 über eigenem 12.pdf: die eigene Datei heißt danach 12 (kept).pdf, mit Hinweis",
  "10. Falsches Token: das Embed meldet die Ablehnung und zeigt kein PDF",
  "10b. Falsches Token: Meldung hat den Knopf Open settings und sagt nicht offline",
  "11. Server unerreichbar: das Embed zeigt das PDF aus dem Cache und sagt es",
  "12. Titelabgleich: ein neuer Lauf-Ordner mit Vorabstand, Stub umbenannt, Link nachgezogen, Meldung nennt den Ordner",
  "13. Suche und Einfügen: der Befehl setzt das Embed eines gefundenen Dokuments in die Notiz",
  "14. Der Zugang des Laufs steht weder in data.json noch im Vault noch im Schlüsselbund der Instanz",
  "15. Ein vorhandenes Token im Schlüsselbund der Instanz (Stand vor einem Update) wird nach dem Neuladen gelesen",
  "16. Text als Notiz holen legt die Notiz neben der .paperless-Datei an und öffnet sie",
  "17. Zweiter Lauf ohne Änderung schreibt nichts",
  "18. Von Hand Geändertes wird nur nach Bestätigung überschrieben (Abbrechen lässt es)",
  "19. Nach dem Überschreiben liegt der alte Stand bereit, auch nach dem Umbenennen der Notiz",
  "20. Nach paperless auslagern: hochgeladen, Link auf die .paperless-Datei umgestellt, Original im Ordner .trash",
  "21. Der geholte Text bleibt Text, auch wenn ein anderes Plugin Codeblöcke liest",
  PUNKT_22,
  PUNKT_23,
  PUNKT_24,
] as const;

/** Text von Dokument 102 des Demo-Servers, für Punkt 21: harmlos, aber für ein Plugin, das Codeblöcke liest, eine Rechnung. */
const KLARTEXT = "= 1 + 1";
const KLARTEXT_ID = 921;

const bilanz = createBilanz({ punkte: PUNKTE });
const { record } = bilanz;

/**
 * Fixture-Vault aus `docs/images/fixture/` aufbauen (`buildVault`, pluginneutral). Zugangsdaten schreibt das Setup
 * keine: Die `data.json` wird neu angelegt, ein Altwert aus einem früheren Lauf verschwindet damit.
 */
async function setupVault(): Promise<void> {
  const vaultDir = stagingVaultDir("paperless-storage");
  const log = buildVault({ repoRoot: REPO_ROOT, vaultDir, fixtureDir: FIXTURE_DIR, pluginId: PLUGIN_ID });
  for (const zeile of log) console.log(`  ${zeile}`);

  const dataFile = join(vaultDir, ".obsidian", "plugins", PLUGIN_ID, "data.json");
  writeFileSync(dataFile, JSON.stringify({ cacheFolder: "_paperless-storage/", hideCacheFolder: true }, null, 2));
  console.log(`  data.json ohne Zugangsdaten: ${dataFile}`);
  console.log(`\nVault: ${vaultDir}\nZweitinstanz neu starten (Kopfkommentar), dann: npm run smoke:gui -- --port <port>`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("setup")) {
    await setupVault();
    return;
  }
  const portRaw = args.value("port");
  if (!portRaw || !Number.isInteger(Number(portRaw))) {
    throw new Error(
      "--port <Port> ist Pflicht (Zweitinstanz mit eigenem Profil und Port, Kopfkommentar). " +
        "Es gibt keinen Standardport: 9222 ist die reguläre Instanz.",
    );
  }
  const port = Number(portRaw);
  const keep = args.has("keep");
  const docArg = args.value("doc");
  const forceDemo = args.has("demo");
  const probe = args.has("probe-zugang");
  const echt = args.has("echt");
  if ([forceDemo, probe, echt].filter(Boolean).length > 1) throw new Error("--demo, --echt und --probe-zugang schließen einander aus.");
  let docId = Number(docArg ?? 1);
  const vault = args.value("vault") ?? PLUGIN_ID;
  // Vor dem Andocken: ein fehlender Eintrag soll den Lauf beenden, bevor er etwas anfasst.
  let zugang: Zugang | null = null;
  if (echt) zugang = zugangAusSchluesselbund(args.value("schluesselbund") ?? SCHLUESSELBUND_DIENST, security);
  else if (!forceDemo && !probe) zugang = zugangAusUmgebung(process.env);

  console.log(`GUI-Smoke — Obsidian auf Port ${port}`);
  // `attachTo` unterscheidet Haupt- und Einstellungen-Fenster an der Sache (nur das
  // Hauptfenster trägt einen Workspace), nicht am lokalisierten Titel.
  const cdp = await attachTo("workspace", port, vault);
  if (!cdp) {
    throw new Error(
      `Kein Obsidian-Hauptfenster auf Port ${port} für Vault „${vault}“. ` +
        "Läuft die Zweitinstanz mit --remote-debugging-port? (siehe Kopfkommentar)",
    );
  }
  // Ausserhalb des try, damit das `finally` sie auch nach einem Abbruch mitten im Lauf
  // zurueckschreiben kann — sonst bliebe der Vault im Smoke-Zustand stehen.
  let previousHideCacheFolder: boolean | null = null;
  let previousEmbedHeight: number | null | "unset" = "unset";
  let previousCacheFolder: string | null = null;
  let cacheFolderAngelegt = false;
  let demo: DemoServer | null = null;
  let probeServer: DemoServer | null = null;
  let probeDienst: string | null = null;
  let vorherLinksNachziehen: boolean | null = null;
  let gegenstelleName: "Demo" | "echt" | "Probe" | "keine" = "keine";
  let cacheFolderName = "";
  // Die `ungeklaert`-Warnung gehoert in die Abschlusszeile, nicht nur nach oben ins
  // Protokoll: wer eine Runde faehrt, liest die letzte Zeile — und ein Lauf, dessen
  // Herkunft ungeprueft blieb, darf nicht aussehen wie einer, der belegt ist.
  let herkunftsWarnung: string | null = null;

  // Alles, was der Lauf am Vault, an den Plugin-Einstellungen und am Demo-Server aendert, raeumen drei Schritte des
  // Abbruch-Moduls der Bruecke zurueck (`beimAbbruch`, angemeldet VOR der ersten Aenderung; je Schritt hoechstens 1 s,
  // deshalb getrennt). Normalweg: `finally` schliesst sie rueckwaerts. Ctrl-C/SIGTERM: das Modul sperrt den Hauptzweig,
  // faehrt sie rueckwaerts, druckt die Bilanz, Exit 130. Der fruehere lokale Handler lief neben dem `finally` her (Rennen)
  // und raeumte nur die Einstellungen auf, nicht die Smoke-Dateien. Die `previous*`-Vorwerte liest jeder Schritt per
  // closure zum Zeitpunkt des Aufrufs (kein Snapshot). Alle Schritte sind idempotent.
  const einstellungenZurueck = async (): Promise<void> => {
    // Vor dem hideCacheFolder-Teil: dessen applyCacheFolderVisibility() soll die Regel schon fuer den ECHTEN Ordner schreiben.
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      if (p) {
        // Zuerst die Netz-Punkte zurück, dann den Zugang des Laufs: erst danach darf wieder gespeichert werden.
        const c = p.controller;
        if (c.smokeNetz) { Object.assign(c.settings, c.smokeNetz); delete c.smokeNetz; }
        if (c.smokeZugang) { delete c.saveSettings; Object.assign(c.settings, c.smokeZugang); delete c.smokeZugang; }
        ${vorherLinksNachziehen !== null ? `app.vault.setConfig("alwaysUpdateLinks", ${JSON.stringify(vorherLinksNachziehen)});` : ""}
        ${previousCacheFolder !== null ? `p.controller.settings.cacheFolder = ${JSON.stringify(previousCacheFolder)};` : ""}
        ${previousEmbedHeight !== "unset" ? `p.controller.settings.embedHeight = ${JSON.stringify(previousEmbedHeight)};` : ""}
        ${previousHideCacheFolder !== null ? `p.controller.settings.hideCacheFolder = ${JSON.stringify(previousHideCacheFolder)};` : ""}
        await p.controller.saveSettings();
        ${previousHideCacheFolder !== null ? "if (p.controller.applyCacheFolderVisibility) p.controller.applyCacheFolderVisibility();" : ""}
      }
      return true;
    `);
  };
  const dateienZurueck = async (): Promise<void> => {
    if (keep) return;
    await cdp.evaluate(`
      const notePath = ${JSON.stringify(SMOKE_NOTE)};
      const stubPath = ${JSON.stringify(SMOKE_STUB)};
      const note = app.vault.getAbstractFileByPath(notePath);
      if (note) await app.vault.delete(note);
      const stub = app.vault.getAbstractFileByPath(stubPath);
      if (stub) await app.vault.delete(stub);
      const smokeCache = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_CACHE_FOLDER)});
      if (smokeCache) await app.vault.delete(smokeCache, true);
      const netz = app.vault.getAbstractFileByPath(${JSON.stringify(NETZ_ORDNER)});
      if (netz) await app.vault.delete(netz, true);
      ${cacheFolderAngelegt ? `const folder = app.vault.getAbstractFileByPath(${JSON.stringify(cacheFolderName)}); if (folder) await app.vault.delete(folder, true);` : ""}
      return true;
    `);
  };
  const anmelden = (name: string, fn: () => Promise<unknown>) =>
    beimAbbruch(async () => {
      try {
        await fn();
      } catch (e) {
        if (istAbgebrochen()) throw e;
        console.log(`Aufraeumen (${name}) fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, name);
  // Rueckwaerts gefahren: zuerst der Demo-Server, dann die Dateien, zuletzt die Einstellungen.
  const einstellungen = anmelden("Einstellungen zurücksetzen", einstellungenZurueck);
  const dateien = anmelden("Smoke-Dateien entfernen", dateienZurueck);
  const demoServer = anmelden("Demo-Server schließen", async () => { await demo?.close(); await probeServer?.close(); });
  const probeEintrag = anmelden("Probe-Eintrag aus dem Schlüsselbund entfernen", async () => {
    if (probeDienst === null) return;
    security(["delete-generic-password", "-s", probeDienst]);
    probeDienst = null;
    console.log("Probe-Eintrag aus dem Schlüsselbund entfernt.");
  });

  try {
    // Ohne Sichtbarkeit drosselt Chromium den Renderer (gemessen 2026-08-06 und 2026-08-14: DOM
    // bleibt leer, obwohl `app.workspace` den Zustand korrekt meldet — man debuggt ein Phantom).
    // `requireVisible` stellt sie her und bricht mit Handlungsanweisung ab, wenn das nicht reicht.
    await requireVisible(cdp);

    // Vertrauensdialog bestätigen, Restricted Mode aufheben, Plugin laden (frisches Profil).
    const vorbereitet = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: vault, sprache: "en" });
    console.log(`Instanz: ${vorbereitet.hinweis}`);

    const vaultInfo = await cdp.evaluate<{ name: string; basePath: string; configDir: string }>(`
      if (!window.app?.appId) return { name: "", basePath: "", configDir: "" };
      return { name: app.vault.getName(), basePath: app.vault.adapter.basePath, configDir: app.vault.configDir };
    `);
    if (!vaultInfo.name) throw new Error("Obsidians `app` ist im Renderer nicht erreichbar.");
    console.log(`Vault: ${vaultInfo.name}\n`);

    // Laeuft dieser Lauf gegen den eigenen Stand? Die Frage, gegen die die Versionszeile
    // eine Zeile weiter unten strukturell blind ist: Store-Build und Repo-Build tragen
    // dieselbe Nummer. Am 2026-08-30 standen dachweit 69 von 150 gruenen Pruefpunkten auf
    // einem Build, der nicht belegt der Repo-Stand war.
    //
    // Der Pfad kommt aus der LAUFENDEN Instanz, nicht aus `stagingVaultDir(...)` — dieser
    // Treiber dockt per `--vault` an ein beliebiges Fenster an, und ein Check gegen den
    // Staging-Pfad pruefte dann eine Datei, die mit dem Lauf nichts zu tun hat.
    // Geprueft wird, was gemessen wird (Lesson 2026-09-02/kuro-gamification).
    requireEigenerBuild(
      join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID, "main.js"),
      // Der Vergleichsstand muss frisch sein — `npm run build` baut ihn direkt davor.
      join(REPO_ROOT, "main.js"),
      (meldung) => {
        herkunftsWarnung = meldung;
        console.warn(meldung);
      },
    );

    const plugin = await cdp.evaluate<{ ok: boolean; version?: string; aufPlatte?: string; configured?: boolean }>(`
      const id = ${JSON.stringify(PLUGIN_ID)};
      // Das Plugin NEU LADEN, bevor irgendetwas gemessen wird. \`npm run deploy\` ersetzt nur
      // Dateien; die laufende Instanz behaelt den zuvor geladenen Code im Speicher. Ohne
      // diesen Schritt misst der Smoke gegen ein offenes Fenster den Stand vom Fenster-
      // Oeffnen und meldet ihn als Ergebnis fuer den gerade gebauten — so laeuft eine
      // kaputte Version gruen durch.
      //
      // Der Herkunfts-Guard oben deckt das NICHT ab: er vergleicht Platte gegen Repo,
      // nicht Speicher gegen Platte. Zwei Fragen, die gleich aussehen und es nicht sind.
      if (app.plugins.plugins[id]) {
        await app.plugins.disablePlugin(id);
        await new Promise((r) => setTimeout(r, 500));
      }
      await app.plugins.enablePlugin(id);
      await new Promise((r) => setTimeout(r, 1200));
      const p = app.plugins.plugins[id];
      if (!p) return { ok: false };
      // Zwei Quellen, absichtlich: \`manifest.version\` liest Obsidian beim Vault-START,
      // ein Deploy dazwischen aendert sie NICHT. Der Plattenstand ist die Aussage ueber
      // die gemessene Datei (Lesson 2026-09-02/kuro-gamification).
      let aufPlatte;
      try {
        const roh = await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${JSON.stringify(PLUGIN_ID)} + "/manifest.json");
        aufPlatte = JSON.parse(roh).version;
      } catch (e) { aufPlatte = undefined; }
      return { ok: true, version: p.manifest.version, aufPlatte, configured: !!(p.controller.settings.serverUrl && p.controller.settings.apiToken) };
    `);
    if (!plugin.ok) throw new Error(`Plugin ${PLUGIN_ID} ist nicht geladen (${vorbereitet.hinweis}). Erst \`npm run deploy\`.`);
    // Gegenstelle: Zugang aus Schlüsselbund oder Umgebung (echt), die Probe mit erfundenen Werten, ein in der Instanz
    // von Hand eingetragener Zugang (echt), sonst der Demo-Server. Was der Treiber setzt, bleibt im Speicher.
    if (probe) {
      const token = `probe-${randomBytes(12).toString("hex")}`;
      probeServer = await startDemoServer(0, token);
      if (args.has("ohne-schluesselbund")) {
        // Für Sitzungen ohne Zugriff auf den Schlüsselbund („User interaction is not allowed“): misst den Rest des Wegs.
        zugang = zugangAusUmgebung({ PAPERLESS_URL: probeServer.url, PAPERLESS_TOKEN: token });
        console.log(`Probe ohne Schlüsselbund: erfundenes Token ${token}`);
      } else {
        const dienst = `${SCHLUESSELBUND_DIENST}-probe-${randomBytes(4).toString("hex")}`;
        security(["add-generic-password", "-s", dienst, "-a", probeServer.url, "-w", token]);
        probeDienst = dienst; // erst jetzt gibt es etwas zu entfernen
        zugang = zugangAusSchluesselbund(dienst, security);
        console.log(`Probe: erfundenes Token ${token} im Schlüsselbund-Eintrag ${dienst}`);
      }
    }
    let ziel: { serverUrl: string; apiToken: string } | null = null;
    if (zugang) {
      gegenstelleName = probe ? "Probe" : "echt";
      ziel = zugang;
      console.log(`Zugang aus: ${probe && args.has("ohne-schluesselbund") ? "Probe ohne Schlüsselbund" : zugang.quelle}`);
    } else if (plugin.configured === true && !forceDemo) {
      gegenstelleName = "echt";
    } else {
      demo = await startDemoServer(0);
      ziel = { serverUrl: demo.url, apiToken: DEMO_TOKEN };
      gegenstelleName = "Demo";
    }
    if ((demo || probe) && docArg === undefined) docId = 101;
    if (ziel) {
      await cdp.evaluate(`
        const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller;
        const vorher = { serverUrl: c.settings.serverUrl, apiToken: c.settings.apiToken };
        const speichern = c.saveSettings;
        // Gespeichert wird immer der Stand von vorher; der synchrone Teil von saveSettings liest die Werte, bevor
        // sie zurückgetauscht werden.
        c.saveSettings = function () {
          const jetzt = { serverUrl: this.settings.serverUrl, apiToken: this.settings.apiToken };
          Object.assign(this.settings, vorher);
          const laeuft = speichern.call(this);
          Object.assign(this.settings, jetzt);
          return laeuft;
        };
        c.smokeZugang = vorher;
        Object.assign(c.settings, ${JSON.stringify({ serverUrl: ziel.serverUrl, apiToken: ziel.apiToken })});
        return true;
      `).catch(() => {
        // Ohne die Renderer-Meldung: sie zitiert den Ausdruck und damit das Token.
        throw new Error("Der Zugang ließ sich nicht in die Instanz setzen.");
      });
    }
    console.log(`Gegenstelle: ${gegenstelleName}${demo ? ` (${demo.url}, Dokument ${docId})` : ` (Dokument ${docId})`}`);
    // Nicht \"Version im Vault\" nennen: `enablePlugin` laedt den CODE neu, das MANIFEST
    // nicht — das liest Obsidian beim Vault-Start. Die geladene Nummer ist also eine Aussage
    // ueber den App-Start, die Platte eine ueber die gemessene Datei. Weichen sie ab, liegt
    // ein neuerer Build da, dessen Manifest die Instanz nicht kennt.
    console.log(`Plugin-Version — Obsidians Speicher: ${plugin.version} · manifest.json auf Platte: ${plugin.aufPlatte ?? "nicht lesbar"}\n`);

    const cacheFolder = await cdp.evaluate<string>(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const raw = (p.controller.settings.cacheFolder ?? "").trim();
      const chosen = raw === "" ? "_paperless-storage" : raw;
      return chosen.replace(/^\\/+|\\/+$/g, "");
    `);

    // Vorbedingung der Punkte 1–2c: der Cache-Ordner steht im Explorer. Das Fixture hat ihn nicht
    // (ohne Server legt ihn kein Embed an), und ein Fehlen sah aus wie ein roter Punkt am Plugin.
    // Wird er hier angelegt, räumt das `finally` ihn wieder ab.
    cacheFolderName = cacheFolder;
    cacheFolderAngelegt = await cdp.evaluate<boolean>(`
      const folder = ${JSON.stringify(cacheFolder)};
      if (app.vault.getAbstractFileByPath(folder)) return false;
      await app.vault.createFolder(folder);
      return true;
    `);

    previousHideCacheFolder = await cdp.evaluate<boolean>(`
      return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller.settings.hideCacheFolder;
    `);
    previousEmbedHeight = await cdp.evaluate<number | null>(`
      return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller.settings.embedHeight;
    `);

    // --- 1./2. Cache-Ordner-Sichtbarkeit (Kit folder-hide, Constructable Stylesheet) ---
    // Mutation und Wartephase sind getrennt: `pollUntil` fragt Node-seitig in eigenen,
    // kurzen `Runtime.evaluate`-Aufrufen nach — `Cdp.send` bricht sonst nach 30 s ab.
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.hideCacheFolder = true;
      await p.controller.saveSettings();
      p.controller.applyCacheFolderVisibility();
      return true;
    `);
    const hiddenState = await pollUntil<string>(
      cdp,
      `
        const el = document.querySelector('.nav-folder-title[data-path="${cacheFolder}"]');
        if (!el) return null;
        return getComputedStyle(el).display;
      `,
      8000,
    );
    record(
      "1. Cache-Ordner ausgeblendet bei hideCacheFolder=true",
      hiddenState === "none",
      hiddenState === null ? "Ordner-Element nicht im Explorer gefunden" : `display: ${hiddenState}`,
    );

    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.hideCacheFolder = false;
      await p.controller.saveSettings();
      p.controller.applyCacheFolderVisibility();
      return true;
    `);
    const visibleState = await pollUntil<string>(
      cdp,
      `
        const el = document.querySelector('.nav-folder-title[data-path="${cacheFolder}"]');
        if (!el) return null;
        return getComputedStyle(el).display;
      `,
      8000,
    );
    record(
      "2. Cache-Ordner wieder sichtbar bei hideCacheFolder=false",
      visibleState !== null && visibleState !== "none",
      visibleState === null ? "Ordner-Element nicht im Explorer gefunden" : `display: ${visibleState}`,
    );

    // --- 2b. Die Kinder des Ordners sind mit ausgeblendet (Kit folder-hide, ab Kit 0.43.0) ---
    // Ein aufgeklappter Ordner hat sein `.nav-folder-children` als Geschwister des Titels; nur den
    // Titel zu verstecken liess die Cache-Dateien im Explorer stehen. Ein zugeklappter Ordner
    // hat gar kein Kinder-Element — deshalb vorher aufklappen (fileItems[..].setCollapsed).
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.hideCacheFolder = true;
      await p.controller.saveSettings();
      p.controller.applyCacheFolderVisibility();
      const view = app.workspace.getLeavesOfType("file-explorer")[0]?.view;
      await view?.fileItems?.[${JSON.stringify(cacheFolder)}]?.setCollapsed?.(false);
      return true;
    `);
    const childrenState = await pollUntil<string>(
      cdp,
      `
        const t = document.querySelector('.nav-folder-title[data-path="${cacheFolder}"]');
        const k = t?.nextElementSibling;
        if (!k || !k.classList.contains("nav-folder-children")) return null;
        return getComputedStyle(k).display;
      `,
      8000,
    );
    record(
      "2b. Kinder des ausgeblendeten Cache-Ordners sind mit ausgeblendet",
      childrenState === "none",
      childrenState === null ? "aufgeklappter Ordner hat kein .nav-folder-children" : `display: ${childrenState}`,
    );

    // --- 2c. Das Stylesheet haengt am Hauptfenster, auch wenn ein Pop-out offen ist ---
    // Nach dem Umbau auf rootSplit.doc gemessen: das Blatt gehoert an das Dokument des
    // Datei-Explorers, nie an das Pop-out (dort waere der Ordner weiter sichtbar).
    const popout = await cdp.evaluate<string>(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const leaf = app.workspace.openPopoutLeaf();
      try {
        await new Promise((r) => setTimeout(r, 1500));
        const popDoc = leaf.view.containerEl.ownerDocument;
        const mainDoc = app.workspace.rootSplit.doc;
        p.controller.settings.hideCacheFolder = false; p.controller.applyCacheFolderVisibility();
        p.controller.settings.hideCacheFolder = true;  p.controller.applyCacheFolderVisibility();
        const mine = (d) => [...d.adoptedStyleSheets].some((s) =>
          [...s.cssRules].some((r) => r.cssText.includes(${JSON.stringify(cacheFolder)})));
        return JSON.stringify({ separate: popDoc !== mainDoc, main: mine(mainDoc), pop: mine(popDoc) });
      } finally {
        leaf.detach();
      }
    `);
    const pop = JSON.parse(popout) as { separate: boolean; main: boolean; pop: boolean };
    record(
      "2c. Blatt haengt am Hauptfenster-Dokument, nicht am Pop-out",
      pop.separate && pop.main && !pop.pop,
      `Pop-out-Dokument getrennt: ${pop.separate} · Blatt im Hauptfenster: ${pop.main} · im Pop-out: ${pop.pop}`,
    );

    // Zurück auf den Vorwert, bevor der Embed-Teil beginnt (kosmetisch sauberer Vault
    // während der restlichen Checks).
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.hideCacheFolder = ${JSON.stringify(previousHideCacheFolder)};
      await p.controller.saveSettings();
      p.controller.applyCacheFolderVisibility();
      return true;
    `);

    // --- Szene fuer Embed-/Hoehe-Checks herstellen ---------------------------
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.embedHeight = 500;
      await p.controller.saveSettings();

      const stubBody = JSON.stringify({ id: ${docId}, title: "GUI-Smoke" }, null, 2) + "\\n";
      const stubPath = ${JSON.stringify(SMOKE_STUB)};
      const existingStub = app.vault.getAbstractFileByPath(stubPath);
      if (existingStub) await app.vault.modify(existingStub, stubBody);
      else await app.vault.create(stubPath, stubBody);

      const noteBody = "# GUI-Smoke (automatisch erzeugt, wird nach dem Lauf gelöscht)\\n\\n![[" + stubPath + "]]\\n";
      const notePath = ${JSON.stringify(SMOKE_NOTE)};
      const existingNote = app.vault.getAbstractFileByPath(notePath);
      if (existingNote) await app.vault.modify(existingNote, noteBody);
      else await app.vault.create(notePath, noteBody);

      // Erst weg-navigieren, dann hin: ein bereits offenes Ziel-File (Leftover von
      // frueheren --keep-Laeufen oder manueller Interaktion) rendert seine Embeds sonst
      // NICHT neu, und die gerade gesetzte embedHeight griffe erst beim naechsten
      // echten Reload — Check 4 misst dann eine veraltete Hoehe (gemessen 2026-08-06).
      const neutral = app.vault.getMarkdownFiles().find((f) => f.path !== notePath);
      if (neutral) await app.workspace.getLeaf(false).openFile(neutral);

      const note = app.vault.getAbstractFileByPath(notePath);
      await app.workspace.getLeaf(false).openFile(note, { state: { mode: "preview" } });
      return true;
    `);

    // --- 3. Embed rendert das PDF --------------------------------------------
    // Signal ist `.pdf-toolbar` (erscheint erst, wenn Obsidians PDF-Viewer wirklich
    // initialisiert hat), NICHT scrollHeight>clientHeight: der `.internal-embed`-Span
    // wird von applyEmbedHeight/dem Viewer selbst auf die Inhaltsgroesse GESETZT, bleibt
    // also scrollHeight===clientHeight, auch im geladenen Zustand (gemessen 2026-08-06).
    const embedLoaded = await pollUntil<boolean>(
      cdp,
      `
        const span = document.querySelector(".internal-embed");
        return !!span?.querySelector(".pdf-toolbar");
      `,
      15000,
    );
    const embedDiag = await cdp.evaluate<string>(`
      const span = document.querySelector(".internal-embed");
      if (!span) return "kein .internal-embed im DOM";
      const msg = span.querySelector(".paperless-storage-message");
      return msg ? "Meldung stand noch: " + msg.textContent : "kein .pdf-toolbar gefunden";
    `);
    record(
      "3. Embed lädt das PDF (Obsidians PDF-Viewer via embedRegistry)",
      embedLoaded === true,
      embedLoaded ? "" : embedDiag,
    );

    // --- 4. Embed-Hoehe uebersteht Obsidians Zwei-Schub-Ueberschreiben --------
    // Kit-App render-core.ts applyEmbedHeight(): Obsidians PDF-Viewer setzt die eigene Hoehe in
    // ZWEI Schueben (erste Layout-Passe ~300-600ms, zweite nach vollstaendiger
    // Seitenberechnung ~1s spaeter). Ein einmalig abgemeldeter Observer faengt nur die
    // erste ab (Regressions-Gegenstand von Commit 3334377/22d0af6).
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const heightAfter = await cdp.evaluate<string>(`
      const span = document.querySelector(".internal-embed");
      return span ? span.style.height : "(kein Embed)";
    `);
    record(
      "4. Embed-Höhe bleibt bei 500px, auch nach dem zweiten Viewer-Überschreiben",
      heightAfter === "500px",
      `style.height: ${heightAfter}`,
    );

    // --- 5. FileView zeigt dasselbe Dokument im ganzen Pane -------------------
    // Selbes Signal wie Check 3 (`.pdf-toolbar`), aus demselben Grund kein
    // scrollHeight-Vergleich. Der Selektor haengt am Ansichtstyp: `.view-content` allein traf unter
    // Obsidian 1.16.0 zuerst den Datei-Explorer und meldete Rot bei sichtbarem PDF (gemessen 2026-12-08).
    await cdp.evaluate(`
      const stubPath = ${JSON.stringify(SMOKE_STUB)};
      const neutral = app.vault.getMarkdownFiles()[0];
      if (neutral) await app.workspace.getLeaf(false).openFile(neutral);
      const stub = app.vault.getAbstractFileByPath(stubPath);
      await app.workspace.getLeaf(false).openFile(stub);
      return true;
    `);
    const fileViewLoaded = await pollUntil<boolean>(
      cdp,
      `
        const content = document.querySelector('.workspace-leaf-content[data-type="paperless-storage-file-view"] .view-content');
        return !!content?.querySelector(".pdf-toolbar");
      `,
      15000,
    );
    const fileViewDiag = await cdp.evaluate<string>(`
      const content = document.querySelector('.workspace-leaf-content[data-type="paperless-storage-file-view"] .view-content');
      if (!content) return "keine FileView im DOM";
      const msg = content.querySelector(".paperless-storage-message");
      return msg ? "Meldung stand noch: " + msg.textContent : "kein .pdf-toolbar gefunden";
    `);
    record(
      "5. FileView öffnet die .paperless-Datei im ganzen Pane",
      fileViewLoaded === true,
      fileViewLoaded ? "" : fileViewDiag,
    );

    // --- 9. Pruefsumme im Sidecar: geaenderte laedt neu, unveraenderte nicht ----
    // Der Cache aktualisierte nie, weil kein Codepfad die Pruefsumme festhielt. Gemessen wird am
    // Demo-Server: wie oft wurde das PDF abgeholt? Gegen eine echte Instanz laesst sich die
    // Pruefsumme nicht aendern, dort ist der Punkt "nichts gemessen".
    if (demo === null) {
      bilanz.unmeasured("9. Geänderte Prüfsumme lädt das Dokument neu, eine unveränderte nicht (Sidecar)", "Gegenstelle ist keine Demo: die Prüfsumme lässt sich nicht ändern (--demo nutzen).");
    } else {
      const open = async (): Promise<boolean | null> => {
        await cdp.evaluate(`
          const neutral = app.vault.getMarkdownFiles()[0];
          if (neutral) await app.workspace.getLeaf(false).openFile(neutral);
          const stub = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_STUB)});
          await app.workspace.getLeaf(false).openFile(stub);
          return true;
        `);
        return pollUntil<boolean>(cdp, `return !!document.querySelector('.workspace-leaf-content[data-type="paperless-storage-file-view"] .view-content')?.querySelector(".pdf-toolbar");`, 15000);
      };
      await open();
      const vorher = demo.downloads(docId);
      await open();
      const unveraendert = demo.downloads(docId);
      demo.setChecksum(docId, "demo-ersetzt");
      await open();
      const geaendert = demo.downloads(docId);
      await open();
      const danach = demo.downloads(docId);
      record(
        "9. Geänderte Prüfsumme lädt das Dokument neu, eine unveränderte nicht (Sidecar)",
        unveraendert === vorher && geaendert === vorher + 1 && danach === geaendert,
        `Abrufe: vorher ${vorher} · erneut geöffnet ${unveraendert} · Prüfsumme geändert ${geaendert} · danach ${danach}`,
      );
    }

    // --- 6./7. Settings-Tab zeichnet seine Zeilen wirklich -------------------
    // Regressions-Gegenstand von d182c67 (0.1.2): der Tab definiert seine Zeilen
    // deklarativ (`getSettingDefinitions`), gezeichnet werden sie vom Host. Die
    // vitest-Tests sehen weder den echten Host noch die echte `Setting`-API und koennen
    // deshalb nur die Definitionsliste pruefen, nicht das Ergebnis. Hier wird das
    // Ergebnis geprueft: stehen die Zeilen im DOM?
    interface SettingsProbe {
      ok: boolean;
      reason?: string;
      expected?: string[];
      missing?: string[];
      tokenInputType?: string | null;
      insecureToggle?: boolean | null;
      insecureSetting?: unknown;
    }
    const settings = await cdp.evaluate<SettingsProbe>(`
      const id = ${JSON.stringify(PLUGIN_ID)};
      const tabs = app.setting?.pluginTabs ?? [];
      const tab = tabs.find((t) => t.id === id || t.plugin?.manifest?.id === id);
      if (!tab) return { ok: false, reason: "Settings-Tab steht nicht in app.setting.pluginTabs" };
      if (typeof app.setting.open !== "function" || typeof app.setting.openTabById !== "function") {
        return { ok: false, reason: "app.setting.open/openTabById fehlt in dieser Obsidian-Version" };
      }
      // Faellt der Tab hinter d182c67 zurueck (keine Definitionsliste) —
      // dann ist das ein roter Pruefpunkt, kein Abbruch. Sonst risse die Gegenprobe
      // gegen eine aeltere Plugin-Version den ganzen Smoke mit.
      if (typeof tab.getSettingDefinitions !== "function") {
        return { ok: false, reason: "Tab hat kein getSettingDefinitions() — deklarative Settings fehlen" };
      }
      // Die Kit-Übersicht liefert Abschnitte (type "group") mit Überschrift und Zeilen darin: beides zählt, die
      // unsichtbare Warnzeile ohne Namen nicht.
      const namen = (items) => items.flatMap((d) => [d.heading ?? d.name, ...(d.items ? namen(d.items) : [])]).filter(Boolean);
      const expected = namen(tab.getSettingDefinitions());

      // NICHT app.setting.containerEl: ab 1.13 zeichnet der Host die Einstellungen in ein
      // ausgelagertes FENSTER (eigenes Dokument), waehrend containerEl der leere
      // modal-container des Hauptfensters bleibt — gemessen 2026-08-14, derselbe
      // Fallstrick, den der Controller (Kit-App) bei applyCacheFolderVisibility schon traegt. Der Tab
      // zeigt in beiden Welten auf seinen eigenen Inhalt.
      const scope = () => tab.containerEl ?? app.setting.containerEl;
      let names = [];
      try {
        app.setting.open();
        app.setting.openTabById(id);
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          names = Array.from(scope().querySelectorAll(".setting-item-name"))
            .map((el) => el.textContent.trim());
          if (expected.every((n) => names.includes(n))) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      } catch (e) {
        return { ok: false, reason: "Einstellungen nicht zu öffnen: " + String(e) };
      }

      const tokenItem = Array.from(scope().querySelectorAll(".setting-item")).find(
        (el) => el.querySelector(".setting-item-name")?.textContent.trim() === "API token",
      );
      const tokenInput = tokenItem?.querySelector("input");
      const type = tokenInput ? tokenInput.type : null;
      const insecureItem = Array.from(scope().querySelectorAll(".setting-item")).find(
        (el) => el.querySelector(".setting-item-name")?.textContent.trim() === "Allow unencrypted on the home network",
      );
      const box = insecureItem?.querySelector(".checkbox-container");
      const insecureToggle = box ? box.classList.contains("is-enabled") : null;
      const insecureSetting = app.plugins.plugins[id].controller.settings.allowInsecureHttp;
      app.setting.close();
      return {
        ok: true,
        expected,
        missing: expected.filter((n) => !names.includes(n)),
        tokenInputType: type,
        insecureToggle,
        insecureSetting,
      };
    `);
    record(
      "6. Settings-Tab zeichnet alle definierten Zeilen",
      settings.ok === true && settings.missing?.length === 0,
      settings.ok
        ? `${settings.expected?.length ?? 0} Zeilen` +
            (settings.missing?.length ? ` · fehlt: ${settings.missing.join(", ")}` : "")
        : (settings.reason ?? "unbekannt"),
    );
    record(
      "6b. Der Schalter „Allow unencrypted on the home network“ erscheint und ist ab Werk aus",
      settings.insecureToggle === false && settings.insecureSetting === false,
      settings.ok
        ? `Schalter: ${settings.insecureToggle === null ? "(keiner)" : settings.insecureToggle ? "an" : "aus"} · Einstellung: ${String(settings.insecureSetting)}`
        : (settings.reason ?? "unbekannt"),
    );
    record(
      "7. API-Token-Zeile ist maskiert (Kit-Geheimnis-Zeile)",
      settings.tokenInputType === "password",
      settings.ok ? `input.type: ${settings.tokenInputType ?? "(kein Eingabefeld)"}` : "Tab nicht geöffnet",
    );

    // --- 7b. Hilfe-Zeile (UI-STANDARD §8) ------------------------------------
    // Position und Bedienung, nicht Wortlaut: die ERSTE Zeile des Tabs traegt einen Text-Knopf und
    // den Icon-Knopf (`bug`, Tooltip als Name). Punkt 6 belegt nur, DASS die Zeile gezeichnet wird;
    // dass sie OBEN steht, misst erst dieser Punkt.
    const hilfe = await cdp.evaluate<{ ok: boolean; name?: string; knoepfe?: number; icon?: string | null }>(`
      const id = ${JSON.stringify(PLUGIN_ID)};
      const tab = (app.setting?.pluginTabs ?? []).find((t) => t.id === id || t.plugin?.manifest?.id === id);
      if (!tab) return { ok: false };
      app.setting.open();
      app.setting.openTabById(id);
      const scope = () => tab.containerEl ?? app.setting.containerEl;
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !scope().querySelector(".setting-item")) await new Promise((r) => setTimeout(r, 100));
      const erste = scope().querySelector(".setting-item");
      const out = erste ? {
        ok: true,
        name: erste.querySelector(".setting-item-name")?.textContent?.trim() ?? "",
        knoepfe: erste.querySelectorAll("button").length,
        icon: erste.querySelector(".extra-setting-button")?.getAttribute("aria-label") ?? null,
      } : { ok: false };
      app.setting.close();
      return out;
    `);
    record(
      "7b. Die Hilfe-Zeile steht als erste Zeile im Tab, mit Text-Knopf und Icon-Knopf",
      hilfe.ok === true && !!hilfe.name && hilfe.knoepfe === 1 && !!hilfe.icon,
      hilfe.ok ? `erste Zeile „${hilfe.name}“ · Text-Knöpfe ${hilfe.knoepfe} · Icon „${hilfe.icon ?? "keiner"}“` : "Tab nicht geöffnet",
    );

    // --- 8. Cache-Leeren geht in den Papierkorb, nicht in die endgueltige Loeschung ---
    // Regressions-Gegenstand von aab247a (0.1.2): `fileManager.trashFile` respektiert die
    // Papierkorb-Einstellung des Nutzers, `vault.delete` ignoriert sie. Welche der beiden
    // aufgerufen wird, ist am Ergebnis nicht ablesbar — beide lassen die Datei
    // verschwinden. Der Check misst deshalb den Aufruf selbst.
    previousCacheFolder = await cdp.evaluate<string>(`
      return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller.settings.cacheFolder;
    `);
    // 8a — ein per Ctrl-C abgebrochener Vorlauf haette `previousCacheFolder` NIE
    // zurueckgeschrieben; der hier gelesene Wert waere dann schon der Smoke-Ordner statt des
    // echten. SMOKE_CACHE_FOLDER ist ein unwahrscheinlicher echter Ordnername — als Signatur
    // fuer genau dieses Leftover-Muster tragbar (anders als hideCacheFolder/embedHeight, die
    // beide Werte legitim vom Nutzer stammen koennten).
    const kaputterCacheFolder = previousCacheFolder === SMOKE_CACHE_FOLDER;
    record(
      "8a. Kein liegen gebliebener Smoke-Cache-Ordner aus einem abgebrochenen Vorlauf",
      !kaputterCacheFolder,
      kaputterCacheFolder
        ? `cacheFolder trug noch ${SMOKE_CACHE_FOLDER} — auf leer (Plugin-Default) zurueckgesetzt`
        : "Ausgangszustand unauffaellig",
    );
    if (kaputterCacheFolder) previousCacheFolder = "";
    interface TrashProbe {
      ok: boolean;
      reason?: string;
      trashed?: string[];
      deleted?: string[];
      stillThere?: boolean;
      rest?: string[];
    }
    // Die Einstellungen aus Punkt 6/7 koennen als eigenes Fenster offen stehen; ein Dialog oeffnet sich dann dort, nicht im
    // Hauptfenster, das dieser Treiber liest. `schliesseEinstellungen` schliesst und macht das Hauptfenster wieder zum aktiven Dokument
    // (Dach `tools/obsidian-cdp`, ersetzt die lokale Abhilfe mit `app.setting.close()` + focus-Ereignis + 300 ms).
    const einstellungenZu = await schliesseEinstellungen(cdp);
    if (!einstellungenZu.hauptAktiv) console.log("WARNUNG: Hauptfenster nicht aktiv nach dem Schliessen der Einstellungen");
    const trash = await cdp.evaluate<TrashProbe>(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.controller.settings.cacheFolder = ${JSON.stringify(SMOKE_CACHE_FOLDER)};
      await p.controller.saveSettings();
      p.controller.applyCacheFolderVisibility();

      const folder = ${JSON.stringify(SMOKE_CACHE_FOLDER)};
      if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
      const victimPath = ${JSON.stringify(SMOKE_CACHE_FILE)};
      const bytes = new TextEncoder().encode("%PDF-1.4\\n%%EOF\\n").buffer;
      const existing = app.vault.getAbstractFileByPath(victimPath);
      if (existing) await app.vault.modifyBinary(existing, bytes);
      else await app.vault.createBinary(victimPath, bytes);

      // Nachweis der angelegten Dateien ist die Prüfsummen-Datei daneben. "12.pdf" ist eine eigene Datei ohne Nachweis.
      for (const stamm of ["7", "7-original"]) {
        const sc = folder + "/" + stamm + ".json";
        if (!app.vault.getAbstractFileByPath(sc)) await app.vault.create(sc, '{"checksum":"smoke"}\\n');
      }
      for (const n of ["7-original.pdf", "fremd.pdf", "12.pdf"]) {
        const pp = folder + "/" + n;
        if (!app.vault.getAbstractFileByPath(pp)) await app.vault.createBinary(pp, bytes);
      }
      const trashed = [];
      const deleted = [];
      const fm = app.fileManager;
      const originalTrash = fm.trashFile;
      const originalDelete = app.vault.delete;
      fm.trashFile = async function (file) { trashed.push(file.path); return await originalTrash.call(fm, file); };
      app.vault.delete = async function (file, force) { deleted.push(file.path); return await originalDelete.call(app.vault, file, force); };
      try {
        // Der Befehls-Callback ist async und wird vom Host nicht awaited — gewartet wird
        // deshalb darauf, dass die Datei verschwindet, nicht auf den Rueckgabewert.
        const ran = app.commands.executeCommandById(${JSON.stringify(PLUGIN_ID)} + ":clear-cache");
        if (!ran) return { ok: false, reason: "Befehl clear-cache ist nicht registriert" };
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline && app.vault.getAbstractFileByPath(victimPath)) {
          await new Promise((r) => setTimeout(r, 100));
          // Rückfrage vor dem Leeren (seit Welle 22): im Dialog bestätigen.
          const go = [...document.querySelectorAll(".modal-container button")].find((b) => /^(remove|entfernen)$/i.test((b.textContent || "").trim()));
          if (go) go.click();
        }
      } finally {
        fm.trashFile = originalTrash;
        app.vault.delete = originalDelete;
      }
      const rest = (app.vault.getAbstractFileByPath(folder)?.children ?? []).map((c) => c.name);
      return { ok: true, trashed, deleted, rest, stillThere: !!app.vault.getAbstractFileByPath(victimPath) };
    `);
    // `deleted` ist bewusst KEIN Fehlschlag-Kriterium: steht die Papierkorb-Einstellung des
    // Vaults auf "endgueltig loeschen", reicht `trashFile` intern an `vault.delete` durch —
    // ein Fehlschlag daran haenge an der Nutzer-Konfiguration, nicht am Code.
    record(
      "8. Cache-Leeren ruft fileManager.trashFile (Papierkorb-Einstellung des Nutzers)",
      trash.ok === true && trash.trashed?.includes(SMOKE_CACHE_FILE) === true && trash.stillThere === false,
      trash.ok
        ? `trashFile: ${trash.trashed?.length ?? 0}× · vault.delete: ${trash.deleted?.length ?? 0}×` +
            (trash.stillThere ? " · Datei liegt noch da" : "") +
            (trash.deleted?.length ? " (durchgereicht — Vault löscht endgültig)" : "")
        : (trash.reason ?? "unbekannt"),
    );

    record(
      "8c. Cache-Leeren: angelegte Dateien (mit Prüfsummen-Datei) weg; fremdes PDF und eigenes 12.pdf ohne Prüfsummen-Datei bleiben",
      trash.ok === true && JSON.stringify([...(trash.rest ?? [])].sort()) === JSON.stringify(["12.pdf", "fremd.pdf"]),
      `übrig: ${JSON.stringify(trash.rest)}`,
    );

    // --- 8d. Stub 12 über eigenem 12.pdf -------------------------------------
    const PUNKT_8D = "8d. Stub 12 über eigenem 12.pdf: die eigene Datei heißt danach 12 (kept).pdf, mit Hinweis";
    if (demo === null) {
      bilanz.unmeasured(PUNKT_8D, "Gegenstelle ist keine Demo: Dokument 12 gibt es dort nicht sicher.");
    } else {
      DEMO_DOCUMENTS.push({ id: 12, title: "Smoke 12", lines: ["Smoke 12"] });
      const eigen = "%PDF-1.4\n%% eigene Datei des Nutzers\n%%EOF\n";
      const r = await cdp.evaluate<{ kept: string | null; neu: string | null; notices: string[] }>(`
        const folder = ${JSON.stringify(SMOKE_CACHE_FOLDER)};
        document.querySelectorAll(".notice").forEach((n) => n.remove());
        const stubPath = folder + "-stub12.paperless";
        const pfad = folder + "/12.pdf";
        const bytes = new TextEncoder().encode(${JSON.stringify(eigen)}).buffer;
        const da = app.vault.getAbstractFileByPath(pfad);
        if (da) await app.vault.modifyBinary(da, bytes); else await app.vault.createBinary(pfad, bytes);
        await app.vault.create(stubPath, JSON.stringify({ id: 12, title: "Smoke 12" }) + "\\n");
        // Eigener Reiter, danach geschlossen: das Löschen des Stubs ließe sonst das Hauptblatt in seinen Verlauf zurückspringen (Punkt 10 liest das zuletzt aktive Blatt).
        const blatt = app.workspace.getLeaf("tab");
        await blatt.openFile(app.vault.getAbstractFileByPath(stubPath));
        const bis = Date.now() + 15000;
        while (Date.now() < bis && !app.vault.getAbstractFileByPath(folder + "/12 (kept).pdf")) await new Promise((r) => setTimeout(r, 150));
        await new Promise((r) => setTimeout(r, 1000));
        const lies = async (p) => (await app.vault.adapter.exists(p)) ? await app.vault.adapter.read(p) : null;
        const out = { kept: await lies(folder + "/12 (kept).pdf"), neu: await lies(pfad),
          notices: [...document.querySelectorAll(".notice")].map((n) => n.textContent) };
        blatt.detach();
        await app.vault.delete(app.vault.getAbstractFileByPath(stubPath));
        return out;
      `);
      record(
        PUNKT_8D,
        r.kept === eigen && r.neu !== null && r.neu !== eigen && r.notices.some((n) => n.includes("12 (kept).pdf")),
        `12 (kept).pdf trägt den alten Inhalt: ${r.kept === eigen} · 12.pdf neu: ${r.neu !== null && r.neu !== eigen} · Hinweis: „${r.notices.find((n) => n.includes("kept")) ?? "keiner"}“`,
      );
    }

    // --- 10./11. Falsches Token und unerreichbarer Server ---------------------
    // Beide Werte werden nur im Speicher getauscht (`smokeNetz` hält den Stand für das Aufräumen). Eigener, leerer
    // Cache-Ordner: bei vorhandenem Cache zeigte das falsche Token das PDF mit Hinweis statt der Ablehnung.
    const netzNotiz = `${NETZ_ORDNER}/netz.md`;
    const netzStub = `${NETZ_ORDNER}/netz.paperless`;
    await cdp.evaluate(`
      const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller;
      const alt = app.vault.getAbstractFileByPath(${JSON.stringify(NETZ_ORDNER)});
      if (alt) await app.vault.delete(alt, true);
      await app.vault.createFolder(${JSON.stringify(NETZ_ORDNER)});
      await app.vault.create(${JSON.stringify(netzStub)}, JSON.stringify({ id: ${docId}, title: "Netz-Smoke" }) + "\\n");
      await app.vault.create(${JSON.stringify(netzNotiz)}, "![[" + ${JSON.stringify(netzStub)} + "]]\\n");
      c.smokeNetz = { serverUrl: c.settings.serverUrl, apiToken: c.settings.apiToken };
      c.settings.cacheFolder = ${JSON.stringify(`${NETZ_ORDNER}/cache`)};
      c.settings.apiToken = "falsches-token-aus-dem-smoke";
      return true;
    `);
    interface EmbedBild { meldung: string; pdf: boolean }
    /** Notiz neu öffnen und warten, bis das Embed fertig ist: PDF-Leiste oder eine Meldung mit `erwartet`. */
    const embedNach = async (erwartet: string): Promise<EmbedBild> => {
      await cdp.evaluate(`
        const neutral = app.vault.getMarkdownFiles().find((f) => !f.path.startsWith(${JSON.stringify(NETZ_ORDNER)}));
        if (neutral) await app.workspace.getLeaf(false).openFile(neutral);
        await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(netzNotiz)}), { state: { mode: "preview" } });
        return true;
      `);
      const lesen = `
        const e = app.workspace.getMostRecentLeaf().view.containerEl.querySelector(".markdown-reading-view .internal-embed");
        const meldung = e?.querySelector(".paperless-storage-message")?.textContent ?? "";
        const pdf = !!e?.querySelector(".pdf-toolbar");
      `;
      await pollUntil<boolean>(cdp, `${lesen} return meldung.includes(${JSON.stringify(erwartet)}) || (${JSON.stringify(erwartet)} === "" && pdf);`, 15000, 250);
      // Der Viewer lädt nach der Meldung: kurz nachsehen, ob doch noch ein PDF erscheint.
      await new Promise((r) => setTimeout(r, 1500));
      return cdp.evaluate<EmbedBild>(`${lesen} return { meldung, pdf };`);
    };

    const abgelehnt = await embedNach("API token rejected");
    record(
      "10. Falsches Token: das Embed meldet die Ablehnung und zeigt kein PDF",
      abgelehnt.meldung.includes("API token rejected") && !abgelehnt.pdf,
      `Meldung: „${abgelehnt.meldung}“ · PDF: ${abgelehnt.pdf}`,
    );
    const knopf = await cdp.evaluate<{ knoepfe: string[]; text: string }>(`
      const e = app.workspace.getMostRecentLeaf().view.containerEl.querySelector(".markdown-reading-view .internal-embed");
      return { knoepfe: [...(e?.querySelectorAll(".paperless-storage-message-action") ?? [])].map((b) => b.textContent), text: e?.textContent ?? "" };
    `);
    record(
      "10b. Falsches Token: Meldung hat den Knopf Open settings und sagt nicht offline",
      knopf.knoepfe.includes("Open settings") && !/offline|unreachable/i.test(knopf.text),
      `Knöpfe: ${JSON.stringify(knopf.knoepfe)} · Text: „${knopf.text}“`,
    );

    await cdp.evaluate(`
      const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller;
      c.settings.apiToken = c.smokeNetz.apiToken;
      return true;
    `);
    const geladen = await embedNach("");
    if (!geladen.pdf) {
      bilanz.unmeasured("11. Server unerreichbar: das Embed zeigt das PDF aus dem Cache und sagt es", `Vorbedingung: das Dokument lud auch mit richtigem Token nicht („${geladen.meldung}“).`);
    } else {
      // Port 1 auf dem eigenen Rechner: nichts hört dort, die Verbindung wird sofort abgelehnt.
      await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller.settings.serverUrl = "http://127.0.0.1:1"; return true;`);
      const offline = await embedNach("Server unreachable");
      record(
        "11. Server unerreichbar: das Embed zeigt das PDF aus dem Cache und sagt es",
        offline.meldung.includes("showing cached copy") && offline.pdf,
        `Meldung: „${offline.meldung}“ · PDF: ${offline.pdf}`,
      );
    }
    await cdp.evaluate(`
      const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller;
      Object.assign(c.settings, c.smokeNetz);
      delete c.smokeNetz;
      return true;
    `);

    // --- 12. Titelabgleich mit Lauf-Schnappschuss -----------------------------
    // Regressions-Gegenstand: mit Kit 0.117.0 nannte die Meldung einen Ordner mit doppeltem `snapshots/by-run`, und
    // Gate und Smoke blieben grün (Welle 41). Nur im Staging-Vault: der Befehl fasst jeden Stub des Vaults an.
    const imStagingVault = resolve(vaultInfo.basePath) === resolve(stagingVaultDir("paperless-storage"));
    const PUNKT_12 = "12. Titelabgleich: ein neuer Lauf-Ordner mit Vorabstand, Stub umbenannt, Link nachgezogen, Meldung nennt den Ordner";
    const titelStub = `${NETZ_ORDNER}/Falscher Titel.paperless`;
    const titelNotiz = `${NETZ_ORDNER}/titel.md`;
    if (!imStagingVault) {
      bilanz.unmeasured(PUNKT_12, "nicht der Staging-Vault: der Befehl würde fremde Stubs umbenennen.");
    } else {
      vorherLinksNachziehen = await cdp.evaluate<boolean>(`
        const vorher = !!app.vault.getConfig("alwaysUpdateLinks");
        app.vault.setConfig("alwaysUpdateLinks", true);
        return vorher;
      `);
      await cdp.evaluate(`
        // Die Stubs der früheren Punkte weg: der Befehl benennte sie mit um.
        const neutral = app.vault.getMarkdownFiles().find((f) => !f.path.startsWith(${JSON.stringify(NETZ_ORDNER)}));
        if (neutral) await app.workspace.getLeaf(false).openFile(neutral);
        for (const pfad of [${JSON.stringify(netzNotiz)}, ${JSON.stringify(netzStub)}, ${JSON.stringify(SMOKE_NOTE)}, ${JSON.stringify(SMOKE_STUB)}]) {
          const f = app.vault.getAbstractFileByPath(pfad);
          if (f) await app.vault.delete(f);
        }
        const stub = ${JSON.stringify(titelStub)};
        await app.vault.create(stub, JSON.stringify({ id: ${docId}, title: "Falscher Titel" }) + "\\n");
        await app.vault.create(${JSON.stringify(titelNotiz)}, "[[" + stub + "]]\\n");
        const bis = Date.now() + 8000;
        while (Date.now() < bis && !app.metadataCache.resolvedLinks[${JSON.stringify(titelNotiz)}]?.[stub]) await new Promise((r) => setTimeout(r, 100));
        return true;
      `);
      interface TitelLauf { neueOrdner: string[]; kopieGleich: boolean; stubs: string[]; linkNachgezogen: boolean; genannt: string }
      const lauf = await cdp.evaluate<TitelLauf>(`
        const adapter = app.vault.adapter;
        const baum = app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots/by-run";
        const laeufe = async () => (await adapter.exists(baum)) ? (await adapter.list(baum)).folders : [];
        const stub = ${JSON.stringify(titelStub)};
        const vorher = await laeufe();
        const alt = await adapter.read(stub);
        app.commands.executeCommandById("${PLUGIN_ID}:sync-titles");
        let meldung = "";
        const bis = Date.now() + 20000;
        while (Date.now() < bis && !(meldung && !app.vault.getAbstractFileByPath(stub))) {
          const knopf = [...document.querySelectorAll(".modal-container button")].find((b) => /^(rename|umbenennen)$/i.test((b.textContent || "").trim()));
          if (knopf) knopf.click();
          meldung ||= [...document.querySelectorAll(".notice")].map((n) => n.textContent).find((x) => x.includes("were saved to")) ?? "";
          await new Promise((r) => setTimeout(r, 150));
        }
        await new Promise((r) => setTimeout(r, 1500));
        const neueOrdner = (await laeufe()).filter((f) => !vorher.includes(f));
        const kopie = neueOrdner.length === 1 && await adapter.exists(neueOrdner[0] + "/files/" + stub) ? await adapter.read(neueOrdner[0] + "/files/" + stub) : null;
        const stubs = app.vault.getFiles().filter((f) => f.extension === "paperless" && f.path.startsWith(${JSON.stringify(`${NETZ_ORDNER}/`)})).map((f) => f.path);
        const notiz = await adapter.read(${JSON.stringify(titelNotiz)});
        const neuerName = stubs.length === 1 ? stubs[0].split("/").pop() : null;
        return {
          neueOrdner,
          kopieGleich: kopie === alt,
          stubs,
          linkNachgezogen: !!neuerName && notiz.includes(neuerName.replace(/\\.paperless$/, "")) && !notiz.includes("Falscher Titel"),
          genannt: /saved to (.*)\\.\\s*$/.exec(meldung)?.[1] ?? "",
        };
      `);
      const umbenannt = lauf.stubs.length === 1 && lauf.stubs[0] !== titelStub;
      record(
        PUNKT_12,
        lauf.neueOrdner.length === 1 && lauf.kopieGleich && umbenannt && lauf.linkNachgezogen && lauf.genannt === lauf.neueOrdner[0],
        `neue Lauf-Ordner: ${lauf.neueOrdner.length} · Kopie gleich Vorabstand: ${lauf.kopieGleich} · umbenannt: ${umbenannt} · Link nachgezogen: ${lauf.linkNachgezogen}` +
          ` · Meldung nennt „${lauf.genannt}“, angelegt ist „${lauf.neueOrdner[0] ?? "keiner"}“`,
      );
    }

    // --- 13. Suche und Einfügen -----------------------------------------------
    // Suchwort: `--suche`, sonst das längste Wort des Titels, den der Server in Punkt 12 geliefert hat. Titel stehen
    // nie in der Ausgabe (bei der echten Instanz sind es private Unterlagen).
    const PUNKT_13 = "13. Suche und Einfügen: der Befehl setzt das Embed eines gefundenen Dokuments in die Notiz";
    const suchwort = args.value("suche") ?? await cdp.evaluate<string>(`
      const f = app.vault.getFiles().find((x) => x.extension === "paperless" && x.path.startsWith(${JSON.stringify(`${NETZ_ORDNER}/`)}));
      if (!f) return "";
      const titel = JSON.parse(await app.vault.read(f)).title;
      return titel === "Falscher Titel" ? "" : (titel.match(/\\p{L}{4,}/gu) ?? []).sort((a, b) => b.length - a.length)[0] ?? "";
    `);
    if (!suchwort) {
      bilanz.unmeasured(PUNKT_13, "kein Suchwort: Punkt 12 hat keinen Titel geliefert (--suche <wort> setzen).");
    } else {
      const suchNotiz = `${NETZ_ORDNER}/suche.md`;
      const eingefuegt = await cdp.evaluate<{ befehl: boolean; treffer: boolean; embed: boolean; stub: boolean; platte?: boolean }>(`
        const notiz = await app.vault.create(${JSON.stringify(suchNotiz)}, "");
        await app.workspace.getLeaf(false).openFile(notiz, { state: { mode: "source" } });
        await new Promise((r) => setTimeout(r, 500));
        app.workspace.activeEditor?.editor?.focus();
        const befehl = app.commands.executeCommandById("${PLUGIN_ID}:insert-document");
        await new Promise((r) => setTimeout(r, 300));
        const feld = document.querySelector(".prompt-input");
        if (!feld) return { befehl, treffer: false, embed: false, stub: false };
        feld.value = ${JSON.stringify(suchwort)};
        feld.dispatchEvent(new Event("input"));
        let eintrag = null;
        const bis = Date.now() + 15000;
        while (Date.now() < bis && !(eintrag = document.querySelector(".prompt .suggestion-item"))) await new Promise((r) => setTimeout(r, 150));
        if (!eintrag) { document.querySelector(".modal-header-button, .prompt-input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return { befehl, treffer: false, embed: false, stub: false }; }
        eintrag.click();
        let link = null;
        const bis2 = Date.now() + 8000;
        while (Date.now() < bis2 && !(link = /!\\[\\[([^\\]]+)\\]\\]/.exec(app.workspace.activeEditor?.editor?.getValue() ?? "")?.[1])) await new Promise((r) => setTimeout(r, 150));
        const ziel = link ? app.metadataCache.getFirstLinkpathDest(link, ${JSON.stringify(suchNotiz)}) : null;
        const stub = ziel?.extension === "paperless" && Number.isInteger(JSON.parse(await app.vault.read(ziel)).id);
        // Der Editor allein belegt nichts: gelesen wird die Datei, sobald Obsidian sie von selbst gesichert hat.
        let platte = false;
        const bis3 = Date.now() + 10000;
        while (link && Date.now() < bis3 && !(platte = (await app.vault.adapter.read(${JSON.stringify(suchNotiz)})).includes("![[" + link + "]]"))) await new Promise((r) => setTimeout(r, 200));
        return { befehl, treffer: true, embed: !!link, stub: !!stub, platte };
      `);
      record(
        PUNKT_13,
        eingefuegt.befehl && eingefuegt.treffer && eingefuegt.embed && eingefuegt.stub && eingefuegt.platte === true,
        `Befehl: ${eingefuegt.befehl} · Treffer: ${eingefuegt.treffer} · Embed in der Notiz: ${eingefuegt.embed} · auf der Platte: ${eingefuegt.platte ?? false} · zeigt auf einen Stub: ${eingefuegt.stub}`,
      );
    }

    // --- 14. Der Zugang des Laufs liegt nirgends auf der Platte ----------------
    const PUNKT_14 = "14. Der Zugang des Laufs steht weder in data.json noch im Vault noch im Schlüsselbund der Instanz";
    if (!ziel) {
      bilanz.unmeasured(PUNKT_14, "der Zugang war in der Instanz von Hand eingetragen, der Treiber hat keinen gesetzt.");
    } else {
      const ablage = await cdp.evaluate<{ inData: boolean; imBund: boolean }>(`
        const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].controller;
        // Während der Zugang im Speicher steht: genau jetzt darf ein Speichern ihn nicht mitnehmen.
        await c.saveSettings();
        const token = c.settings.apiToken;
        const data = await app.vault.adapter.read(app.vault.configDir + "/plugins/${PLUGIN_ID}/data.json");
        // Alle Einträge: seit der Kennung je Vault liegt der Token unter einer Kennung je Vault, nicht mehr unter SECRET_ID.
        const imBund = (app.secretStorage?.listSecrets?.() ?? []).some((i) => app.secretStorage.getSecret(i) === token);
        return { inData: data.includes(token), imBund };
      `);
      const dateienMitToken = dateienMit(vaultInfo.basePath, ziel.apiToken);
      record(
        PUNKT_14,
        !ablage.inData && !ablage.imBund && dateienMitToken.length === 0,
        `data.json: ${ablage.inData} · Schlüsselbund der Instanz: ${ablage.imBund} · Dateien im Vault mit dem Token: ${dateienMitToken.length}` +
          (dateienMitToken.length ? ` (${dateienMitToken.join(", ")})` : ""),
      );
    }

    // --- 16.–19. „Text als Notiz holen“ (nur gegen den Demo-Server: er kennt Text und Namen von Dokument 101) ----------
    if (demo) {
      const STUB = "_pls-textnote.paperless";
      const NOTIZ = "_pls-textnote.md";
      const befehl = `app.commands.executeCommandById("${PLUGIN_ID}:fetch-text-note")`;
      const dialog = `document.querySelector(".modal-container .modal")`;
      await cdp.evaluate(`
        for (const p of ["${STUB}", "${NOTIZ}"]) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f, true); }
        const f = await app.vault.create("${STUB}", JSON.stringify({ id: 101, title: "Acme Consulting" }));
        await app.workspace.getLeaf(false).openFile(f);
        return true;
      `);
      const rufe = async (): Promise<void> => {
        await cdp.evaluate(`
          document.querySelectorAll(".notice").forEach((n) => n.remove());
          await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("${STUB}"));
          ${befehl};
          await new Promise((r) => setTimeout(r, 1500));
          return true;
        `);
      };
      const stand = (): Promise<{ text: string; meldung: string; dialog: string; aktiv: string }> => cdp.evaluate(`
        const f = app.vault.getAbstractFileByPath("${NOTIZ}");
        return { text: f ? await app.vault.adapter.read("${NOTIZ}") : "", meldung: [...document.querySelectorAll(".notice")].map((n) => n.textContent).join(" | "),
          dialog: ${dialog}?.textContent ?? "", aktiv: app.workspace.getActiveFile()?.path ?? "" };
      `);
      await rufe();
      const eins = await stand();
      record("16. Text als Notiz holen legt die Notiz neben der .paperless-Datei an und öffnet sie",
        /paperless-id: ?"?101/.test(eins.text) && eins.text.includes("ACME") && eins.text.includes("Invoice") && eins.aktiv === NOTIZ,
        `aktiv: ${eins.aktiv} · Meldung: ${eins.meldung} · Notiz: ${JSON.stringify(eins.text.slice(0, 400))}`);
      await rufe();
      const zwei = await stand();
      record("17. Zweiter Lauf ohne Änderung schreibt nichts", zwei.text === eins.text && eins.text !== "" && zwei.dialog === "" && /up to date|aktuell/.test(zwei.meldung),
        `gleich: ${zwei.text === eins.text} · Meldung: ${zwei.meldung}`);
      const HAND = "Von Hand ergänzt.";
      await cdp.evaluate(`
        const f = app.vault.getAbstractFileByPath("${NOTIZ}");
        await app.vault.process(f, (t) => t.replace(/(\\n---\\n)/, "$1\\n${HAND}\\n"));
        await new Promise((r) => setTimeout(r, 800));
        return true;
      `);
      const geaendert = (await stand()).text;
      await rufe();
      const frage = await stand();
      const klick = (nr: string): Promise<boolean> => cdp.evaluate(`
        const knoepfe = [...(${dialog}?.querySelectorAll("button") ?? [])];
        const ziel = knoepfe.find((b) => ${nr}.test(b.textContent ?? ""));
        ziel?.click();
        await new Promise((r) => setTimeout(r, 1500));
        return !!ziel;
      `);
      const abgebrochen = await klick("/cancel|abbrechen/i");
      const nachAbbruch = await stand();
      record("18. Von Hand Geändertes wird nur nach Bestätigung überschrieben (Abbrechen lässt es)",
        geaendert.includes(HAND) && frage.dialog !== "" && frage.text === geaendert && abgebrochen && nachAbbruch.text === geaendert,
        `Dialog: ${JSON.stringify(frage.dialog.slice(0, 200))} · Abbrechen: ${abgebrochen} · unverändert: ${nachAbbruch.text === geaendert}`);
      await rufe();
      const bestaetigt = await klick("/overwrite|überschreiben/i");
      const nachOk = await stand();
      // Umbenennen: die Stände hängen am Pfad und müssen mitziehen.
      const staende = await cdp.evaluate<string>(`
        const f = app.vault.getAbstractFileByPath("${NOTIZ}");
        await app.fileManager.renameFile(f, "_pls-textnote-neu.md");
        await new Promise((r) => setTimeout(r, 1500));
        await app.workspace.getLeaf(false).openFile(f);
        app.commands.executeCommandById("${PLUGIN_ID}:file-versions");
        await new Promise((r) => setTimeout(r, 1500));
        const text = ${dialog}?.textContent ?? "";
        ${dialog}?.parentElement?.querySelector(".modal-close-button")?.click();
        return text;
      `);
      record("19. Nach dem Überschreiben liegt der alte Stand bereit, auch nach dem Umbenennen der Notiz",
        bestaetigt && !nachOk.text.includes(HAND) && nachOk.text !== "" && /\d{1,2}[:.]\d{2}/.test(staende),
        `bestätigt: ${bestaetigt} · Handtext weg: ${!nachOk.text.includes(HAND)} · Fenster: ${JSON.stringify(staende.slice(0, 200))}`);
      await cdp.evaluate(`
        for (const p of ["${STUB}", "${NOTIZ}", "_pls-textnote-neu.md"]) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f, true); }
        return true;
      `);
    }

    // --- 20. „Nach paperless auslagern“ (nur gegen den Demo-Server: er nimmt den Upload an und gibt dieselben Bytes zurück) ----------
    if (demo) {
      const PDF = "_pls-offload.pdf";
      const LINKS = "_pls-offload.md";
      const bytes = makePdf(["Auslagern", "Smoke"]).toString("base64");
      const offen = await cdp.evaluate<{ pdf: boolean; stub: boolean; trash: boolean; note: string; meldung: string; dialog: boolean }>(`
        for (const p of ["${PDF}", "${LINKS}", "_pls-offload.paperless"]) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f, true); }
        if (await app.vault.adapter.exists(".trash/${PDF}")) await app.vault.adapter.remove(".trash/${PDF}");
        const pdf = await app.vault.createBinary("${PDF}", Uint8Array.from(atob("${bytes}"), (c) => c.charCodeAt(0)).buffer);
        await app.vault.create("${LINKS}", "Beleg [[${PDF}|Rechnung]] und ![[${PDF}#page=1]]\\n");
        await new Promise((r) => setTimeout(r, 1500));
        document.querySelectorAll(".notice").forEach((n) => n.remove());
        await app.workspace.getLeaf(false).openFile(pdf);
        app.commands.executeCommandById("${PLUGIN_ID}:offload-document");
        await new Promise((r) => setTimeout(r, 1000));
        const knopf = [...document.querySelectorAll(".modal-container .modal button")].find((b) => /upload|hochladen/i.test(b.textContent ?? ""));
        knopf?.click();
        for (let i = 0; i < 40 && app.vault.getAbstractFileByPath("${PDF}"); i++) await new Promise((r) => setTimeout(r, 500));
        await new Promise((r) => setTimeout(r, 1000));
        return { pdf: !!app.vault.getAbstractFileByPath("${PDF}"), stub: !!app.vault.getAbstractFileByPath("_pls-offload.paperless"),
          trash: await app.vault.adapter.exists(".trash/${PDF}"), note: await app.vault.adapter.read("${LINKS}"),
          meldung: [...document.querySelectorAll(".notice")].map((n) => n.textContent).join(" | "), dialog: !!knopf };
      `);
      record("20. Nach paperless auslagern: hochgeladen, Link auf die .paperless-Datei umgestellt, Original im Ordner .trash",
        offen.dialog && !offen.pdf && offen.stub && offen.trash && offen.note.includes("[[_pls-offload.paperless|Rechnung]]") && offen.note.includes("![[_pls-offload.paperless#page=1]]"),
        JSON.stringify(offen).slice(0, 500));
      await cdp.evaluate(`
        for (const p of ["${PDF}", "${LINKS}", "_pls-offload.paperless"]) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f, true); }
        if (await app.vault.adapter.exists(".trash/${PDF}")) await app.vault.adapter.remove(".trash/${PDF}");
        return true;
      `);
    }

    // --- 21. Text bleibt Text neben einem Plugin, das Codeblöcke liest (nur gegen den Demo-Server, eigenes Dokument) ----------
    // Das andere Plugin liegt nicht im Repo: `CODEBLOCK_PLUGIN` nennt einen Ordner mit dessen `main.js` und `manifest.json`. Die Kontrolle belegt, dass es wirklich rechnet.
    if (demo) {
      const PUNKT_21 = "21. Der geholte Text bleibt Text, auch wenn ein anderes Plugin Codeblöcke liest";
      const quelle = process.env["CODEBLOCK_PLUGIN"];
      if (!quelle) bilanz.skipped(PUNKT_21, "CODEBLOCK_PLUGIN nennt keinen Ordner mit dem anderen Plugin (vor einem Release setzen)");
      else {
        const fremd = (JSON.parse(readFileSync(join(quelle, "manifest.json"), "utf8")) as { id: string }).id;
        const ordner = join(vaultInfo.basePath, vaultInfo.configDir, "plugins", fremd);
        const KONTROLLE = "_pls-kontrolle.md", STUB = "_pls-klartext.paperless", NOTIZ = "_pls-klartext.md";
        if (existsSync(ordner)) bilanz.unmeasured(PUNKT_21, `${fremd} liegt schon im Vault, der Treiber fasst es nicht an`);
        else {
          const weg = `for (const p of ["${KONTROLLE}", "${STUB}", "${NOTIZ}"]) { const f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f, true); }`;
          if (DEMO_DOCUMENTS.some((d) => d.id === KLARTEXT_ID)) throw new Vorbedingung(`Demo-Dokument ${KLARTEXT_ID} gibt es schon, Punkt 21 braucht eine freie Nummer`);
          DEMO_DOCUMENTS.push({ id: KLARTEXT_ID, title: "Plain text", lines: [KLARTEXT] });
          mkdirSync(ordner, { recursive: true });
          for (const f of ["main.js", "manifest.json", "styles.css"]) if (existsSync(join(quelle, f))) copyFileSync(join(quelle, f), join(ordner, f));
          try {
            /** Öffnet die Notiz in der Lesesicht und wartet, bis `fertig` zutrifft oder die Zeit um ist; liefert den gezeichneten Text. */
            const gezeichnet = (pfad: string, fertig: string): Promise<string> => cdp.evaluate<string>(`
              const leaf = app.workspace.getLeaf(false);
              await leaf.openFile(app.vault.getAbstractFileByPath("${pfad}"), { state: { mode: "preview" } });
              let text = "";
              for (let i = 0; i < 40; i++) {
                await new Promise((r) => setTimeout(r, 250));
                text = leaf.view.containerEl.querySelector(".markdown-preview-view")?.textContent ?? "";
                if (${fertig}) break;
              }
              return text;
            `);
            await cdp.evaluate(`
              ${weg}
              await app.plugins.loadManifests(); await app.plugins.enablePlugin(${JSON.stringify(fremd)});
              await app.vault.create("${KONTROLLE}", "Wert: \`${KLARTEXT}\` Ende");
              await new Promise((r) => setTimeout(r, 2000));
              return true;
            `);
            const kontrolle = await gezeichnet(KONTROLLE, "/Wert: 2 Ende/.test(text)");
            if (!/Wert: 2 Ende/.test(kontrolle)) bilanz.unmeasured(PUNKT_21, `Kontrolle: ${fremd} rechnet nicht (gezeichnet: ${JSON.stringify(kontrolle.slice(0, 120))})`);
            else {
              const datei = await cdp.evaluate<string>(`
                await app.workspace.getLeaf(false).openFile(await app.vault.create("${STUB}", JSON.stringify({ id: ${KLARTEXT_ID}, title: "Plain text" })));
                app.commands.executeCommandById("${PLUGIN_ID}:fetch-text-note");
                for (let i = 0; i < 40 && !app.vault.getAbstractFileByPath("${NOTIZ}"); i++) await new Promise((r) => setTimeout(r, 250));
                return app.vault.getAbstractFileByPath("${NOTIZ}") ? await app.vault.adapter.read("${NOTIZ}") : "";
              `);
              if (!datei.includes(`\n${KLARTEXT}\n`)) record(PUNKT_21, false, `Der Text steht nicht wörtlich in der Notiz: ${JSON.stringify(datei.slice(-160))}`);
              else {
                const text = await gezeichnet(NOTIZ, "false");
                record(PUNKT_21, text.includes(KLARTEXT), `Kontrolle rechnet (${fremd}) · gezeichnet: ${JSON.stringify(text.slice(0, 200))}`);
              }
            }
          } finally {
            await cdp.evaluate(`
              ${weg}
              await app.plugins.disablePlugin(${JSON.stringify(fremd)});
              await app.vault.adapter.rmdir(app.vault.configDir + "/plugins/" + ${JSON.stringify(fremd)}, true);
              await app.plugins.loadManifests();
              return true;
            `);
          }
        }
      }
    }

    // --- 15. Ein vorhandenes Token bleibt nach dem Neuladen lesbar --------------
    // Zuletzt, weil das Neuladen den im Speicher gesetzten Zugang verwirft. Nur bei leerem Eintrag: ein vorhandener gehört jemandem.
    const PUNKT_15 = "15. Ein vorhandenes Token im Schlüsselbund der Instanz (Stand vor einem Update) wird nach dem Neuladen gelesen";
    const alt = `alt-${randomBytes(12).toString("hex")}`;
    const gelesen = await cdp.evaluate<"belegt" | { gleich: boolean; inData: boolean }>(`
      const id = ${JSON.stringify(PLUGIN_ID)};
      const bund = ${JSON.stringify(SECRET_ID)};
      if (app.secretStorage.getSecret(bund)) return "belegt";
      app.secretStorage.setSecret(bund, ${JSON.stringify(alt)});
      try {
        await app.plugins.disablePlugin(id);
        // Stand vor dem Update: data.json ohne Vault-Salz und Kennungen.
        const dataPfad = app.vault.configDir + "/plugins/" + id + "/data.json";
        const roh = JSON.parse(await app.vault.adapter.read(dataPfad));
        delete roh.vaultSalt; delete roh.secretId; delete roh.previousSecretId;
        await app.vault.adapter.write(dataPfad, JSON.stringify(roh, null, 2));
        await app.plugins.enablePlugin(id);
        await new Promise((r) => setTimeout(r, 1200));
        const token = app.plugins.plugins[id].controller.settings.apiToken;
        const data = await app.vault.adapter.read(app.vault.configDir + "/plugins/" + id + "/data.json");
        return { gleich: token === ${JSON.stringify(alt)}, inData: data.includes(${JSON.stringify(alt)}) };
      } finally {
        // deleteSecret statt setSecret(id, leer): das Leeren lässt den Meta-Eintrag im Schlüsselbund stehen.
        if (typeof app.secretStorage.deleteSecret === "function") await app.secretStorage.deleteSecret(bund);
        else await app.secretStorage.setSecret(bund, "");
      }
    `);
    if (gelesen === "belegt") bilanz.unmeasured(PUNKT_15, "die Instanz trägt schon ein Token, der Treiber überschreibt es nicht.");
    else record(PUNKT_15, gelesen.gleich && !gelesen.inData, `gelesen: ${gelesen.gleich} · in data.json: ${gelesen.inData}`);

    // --- 22.–24. Zugang und Serveradresse (`smoke-server.ts`; nur gegen den Demo-Server) --------------------------------
    // Nach Punkt 15: das Neuladen hat den im Speicher gesetzten Zugang verworfen, gespeichert wird wieder echt.
    if (!demo) for (const p of [PUNKT_22, PUNKT_23, PUNKT_24] as const) bilanz.skipped(p, "nur gegen den Demo-Server (--demo)");
    else {
      await pruefeServer({
        cdp,
        pluginId: PLUGIN_ID,
        pluginDir: join(vaultInfo.basePath, vaultInfo.configDir, "plugins", PLUGIN_ID),
        demo,
        vorfassung: process.env["VORFASSUNG"],
        record,
        unmeasured: (punkt, grund) => bilanz.unmeasured(punkt, grund),
        skipped: (punkt, grund) => bilanz.skipped(punkt, grund),
      });
    }
  } finally {
    // Normalweg: die Schritte rueckwaerts schliessen (Demo-Server, Dateien, Einstellungen). Nach Ctrl-C raeumt das Modul
    // auf, druckt die Bilanz und beendet den Prozess; dieser Zweig darf dann weder ein zweites Mal aufraeumen noch die
    // Bilanz ein zweites Mal drucken.
    await demoServer.schliesse();
    await dateien.schliesse();
    await einstellungen.schliesse();
    await probeEintrag.schliesse();
    if (istAbgebrochen()) return;
    cdp.close();
    // Auch nach einem Fehler im Lauf kommt die Bilanz; `runDriver` macht daraus Exit 2.
    bilanz.abschluss();
  }

  console.log(`Gegenstelle der Embed-Punkte: ${gegenstelleName}`);
  if (herkunftsWarnung) console.log("⚠️  Herkunft des gemessenen Builds ungeprüft — s. Warnung oben.");
}

runDriver(main);
