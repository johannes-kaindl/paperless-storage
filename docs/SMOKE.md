---
plugin: paperless-storage
bereich: internal
summary: "Getrackter CDP-Treiber (npm run smoke:gui, Quelle scripts/gui-smoke.ts) gegen ein laufendes Obsidian."
---

# GUI-Smoke — paperless-storage

Getrackter CDP-Treiber (`npm run smoke:gui`, Quelle `scripts/gui-smoke.ts`) gegen ein **laufendes** Obsidian. Erfüllt CORE-TEST-02 (b) — was gegen einen Mock geprüft ist, ist spezifiziert, nicht getestet. Prüft die Naht zum Host, die die vitest-Tests strukturell nicht sehen können: `embedRegistry`-Verhalten, Obsidians eigenen PDF-Viewer, echte Datei-Explorer-DOM-Mutationen.

CDP-Brücke seit 2026-08-18 aus dem Dach importiert (`tools/obsidian-cdp/`, s. dortige `CLAUDE.md`), nicht mehr inline getragen — sie ist plugin-neutral und lag zuvor byte-identisch in sechs Repos.

## Vault

Läuft seit 2026-08-18 gegen einen eigenen, getrackten Fixture-Vault (`docs/images/fixture/`) statt gegen einen geteilten Arbeits-Vault. Grund: mehrere gleichzeitig offene Obsidian-Fenster teilen sich einen Prozess, und Chromium drosselt jedes nicht fokussierte massiv (`document.visibilityState: hidden`, auch nach `Page.bringToFront` + `osascript activate`) — bei drei offenen Vaults ließ sich das Ziel-Fenster in einer Fernsitzung nicht zuverlässig nach vorn holen. Ein einzeln gestarteter, eigener Vault umgeht das strukturell. Derselbe Fixture dient später auch `scripts/shots.ts` (Skill `readme-shots`, noch nicht eingerichtet).

**Zugangsdaten stehen weder im Fixture noch in der `data.json` des Vaults.** `--setup` legt sie nie ab; der Lauf holt sie für seine Dauer in den Speicher der Instanz (siehe „Gegenstelle“).

## Vorbereitung

Der Smoke läuft in einer **Zweitinstanz** mit eigenem Profil und eigenem Port, nie in der regulären Instanz. Der Ein-Aufruf-Lauf (`../tools/obsidian-cdp/messlauf.sh`, `REPO=paperless-storage`) baut, ruft `--setup`, startet die Instanz und räumt auf. Von Hand:

```bash
npm run build
npm run smoke:gui -- --setup        # Vault aus dem Fixture, ohne Zugangsdaten
```

## Gegenstelle

| Aufruf | Gegenstelle | Woher der Zugang kommt |
|---|---|---|
| `--demo`, oder ohne Schalter und ohne Variablen | lokaler Demo-Server (`scripts/demo-paperless.ts`), Dokument 101 | erfunden |
| `--echt` | echte Instanz, Dokument `--doc <id>` (Standard 1) | macOS-Anmelde-Schlüsselbund, Eintrag `paperless-storage-smoke` (anderer Name: `--schluesselbund <dienst>`) |
| `PAPERLESS_URL` und `PAPERLESS_TOKEN` gesetzt | echte Instanz | Umgebung |
| `--probe-zugang` | Demo-Server mit zufälligem Token | der Treiber legt den Eintrag an, liest ihn und entfernt ihn wieder; mit `--ohne-schluesselbund` ohne Eintrag (für Sitzungen ohne Zugriff: `User interaction is not allowed`) |

Den Eintrag einmal anlegen; `-w` ohne Wert fragt das Token verdeckt ab. Konto ist die Server-Adresse:

```bash
security add-generic-password -U -s paperless-storage-smoke -a https://<server> -w
```

Grenze: Jedes Programm unter demselben Benutzer kann den Eintrag über `security` abfragen.

Der Treiber ersetzt für den Lauf `saveSettings` der Instanz, sodass immer der Stand von vorher gespeichert wird. Punkt 14 misst das: `data.json`, alle Dateien des Vaults und der Schlüsselbund der Instanz enthalten das Token nicht. Der Demo-Server prüft die Naht zum Host (`embedRegistry`, PDF-Viewer), nicht paperless selbst; die Abschlusszeile nennt die Gegenstelle.

Der Cache-Ordner im Explorer ist eine Vorbedingung der Punkte 1–2c. Das Fixture hat ihn nicht, ohne Embed legt ihn niemand an. Der Treiber legt ihn bei Bedarf selbst an und räumt ihn danach wieder ab; der frühere Kaltstart-Effekt (Punkte 1/2 rot im ersten Lauf) entfällt damit.

## Lauf

```bash
npm run smoke:gui -- --port <port>
```

Die Bilanz hat vier Zustände (grün, rot, übersprungen, nichts gemessen); die Soll-Liste ist der Nenner. Exit 1 bei Rot oder "nichts gemessen", Exit 2 bei Abbruch.

## Prüfpunkte

1. Cache-Ordner ausgeblendet bei `hideCacheFolder=true` (Kit `folder-hide`, Constructable Stylesheet — `.nav-folder-title[data-path=…]` auf `display:none`; bis 0.3.0 eine eigene Datei im Plugin, seit dem Wechsel auf das Kit-Modul gelöscht).
2. Cache-Ordner wieder sichtbar bei `hideCacheFolder=false`. 2b. Die Kinder des aufgeklappten Ordners (`.nav-folder-children`) sind mit ausgeblendet. 2c. Das Stylesheet hängt am Hauptfenster-Dokument (`rootSplit.doc`), auch bei offenem Pop-out.
3. `![[…paperless]]`-Embed lädt Obsidians eigenen PDF-Viewer (`embedRegistry`-Adapter, Signal: `.pdf-toolbar` im `.internal-embed`-Span).
4. Embed-Höhe (`embedHeight`-Setting) bleibt stabil, auch nachdem Obsidians PDF-Viewer sie in zwei Schüben zu überschreiben versucht (Kit-App `obsidian/render-core.ts` `applyEmbedHeight`, ~300–600 ms und ~1 s nach dem Laden — gemessen bei der Phase-2-Abnahme).
5. FileView öffnet eine `.paperless`-Datei im ganzen Pane (dasselbe Signal wie 3, aber auf `.view-content` statt `.internal-embed`).
9. Geänderte Prüfsumme lädt das Dokument neu, eine unveränderte nicht (nur gegen den Demo-Server; Zählung der Abrufe, Sidecar `<id>.json` neben dem Cache-PDF). Gegen eine echte Instanz „nichts gemessen“.
6./6b./7./7b./8./8a. Einstellungs-Tab zeichnet alle Zeilen, der Schalter „Allow unencrypted on the home network“ erscheint und ist ab Werk aus, Token-Feld maskiert, Hilfe-Zeile oben, Cache-Leeren über den Papierkorb.
10. Falsches Token (nur im Speicher getauscht, leerer Cache-Ordner): das Embed meldet „API token rejected“ und zeigt kein PDF.
11. Server unerreichbar (Adresse auf `127.0.0.1:1`): das Embed zeigt das PDF aus dem Cache mit dem Hinweis.
12. Titelabgleich: Befehl `sync-titles`, Knopf „Rename“; genau ein neuer Ordner unter `snapshots/by-run`, Kopie gleich dem Vorabstand, Stub umbenannt, Link nachgezogen, die Meldung nennt genau diesen Ordner. Läuft nur im Staging-Vault, weil der Befehl jeden Stub des Vaults anfasst.
13. Suche und Einfügen: Befehl `insert-document`, erster Treffer, `![[…]]` zeigt auf einen Stub und steht auch in der Datei auf der Platte. Suchwort aus dem Titel von Punkt 12 oder `--suche <wort>`.
14. Der Zugang des Laufs liegt nirgends auf der Platte.
15. Ein vorhandenes Token im Schlüsselbund der Instanz (Stand vor einem Update) wird nach dem Neuladen gelesen.
16. „Text als Notiz holen“ legt die Notiz neben der `.paperless`-Datei an und öffnet sie. 17. Ein zweiter Lauf ohne Änderung schreibt nichts. 18. Von Hand Geändertes wird nur nach Bestätigung überschrieben. 19. Danach liegt der alte Stand bereit, auch nach dem Umbenennen der Notiz.
20. „Nach paperless auslagern“: hochgeladen, Link auf die `.paperless`-Datei umgestellt, Original im Ordner `.trash`.
21. Der geholte Text bleibt Text, auch wenn ein anderes Plugin Codeblöcke liest. `CODEBLOCK_PLUGIN=<Ordner>` nennt den Ordner mit `main.js` und `manifest.json` dieses Plugins, es liegt nicht im Repo. Eine Kontrollnotiz belegt, dass es rechnet; sonst gilt der Punkt als nicht gemessen. Ohne die Variable ist er übersprungen. Vor einem Release setzen.

22. Die Serveradresse wird von außen geändert (`data.json` neu geschrieben, wie durch Sync): Beim nächsten Abruf und Verbindungstest bekommt der neue Server keinen Token. Der neue Server ist ein lokaler Mitschreib-Server auf anderem Port; der Abruf am ersten Server vorher ist die Kontrolle.
23. „Nach paperless auslagern“, der Server antwortet auf den Upload mit 307 auf einen anderen Server: Dort kommt keine PDF an, der Befehl meldet einen Fehler, Original und Links bleiben.
24. Übernahme beim Update, im selben Profil und Vault: Token mit der veröffentlichten Fassung speichern, dann den gemessenen Build laden; Abruf und „Nach paperless auslagern“ laufen ohne neue Eingabe. `VORFASSUNG=<Ordner>` nennt den Ordner mit `main.js`, `manifest.json` und `styles.css` der veröffentlichten Fassung (aus deren Tag gebaut, außerhalb des Repos). Ohne die Variable ist der Punkt übersprungen. Vor einem Release setzen.

Die Punkte 16 bis 24 laufen nur gegen den Demo-Server. 22 bis 24 (`scripts/smoke-server.ts`) speichern den Demo-Token über den echten Weg im Schlüsselbund der Test-Instanz und stellen `data.json`, Gerätezustand und Einträge danach wieder her.

Nicht automatisiert (Hand-Runde bleibt nötig): Einstellungs-UI-Feinheiten (Autocomplete-Dropdown-Optik). Der Link-Dialog beim Umbenennen bleibt aus, weil Punkt 12 `alwaysUpdateLinks` für den Lauf setzt.

## Durchläufe

### 2026-08-06 — Obsidian 1.13.5, Plugin 0.1.0 — Ersteinrichtung

**Erster Lauf:** 3/5 grün. Zwei Fehlschläge, beide **im Treiber selbst**, nicht im Plugin — `scrollHeight > clientHeight` als Ladesignal ist für `.internal-embed` und `.view-content` falsch: Obsidians PDF-Viewer *sitzt* den Container passgenau (`style.height` wird gesetzt), er wächst nicht über den Container hinaus. Fix: `.pdf-toolbar`-Präsenz als Signal (erscheint erst nach echter Viewer-Initialisierung). Nach dem Fix zusätzlich ein zweiter Treiber-Mangel gefunden: ein bereits offenes Ziel-File (Leftover aus einem vorherigen `--keep`-Lauf) rendert seine Embeds beim erneuten `openFile()` **nicht neu** — Check 4 maß dadurch eine veraltete Höhe. Fix: vor dem Zielfile immer erst zu einem neutralen File navigieren.

**Nach beiden Treiber-Fixes:** 5/5 grün.

**Gegenprobe:** Fix aus der damaligen eigenen Datei (Commit `7e9071d`, später durch das Kit-Modul `folder-hide` ersetzt, Constructable-Stylesheet- Umstellung) temporär durch ein frühes `return` ausgebaut, deployt, Plugin per `disablePlugin`/`enablePlugin` neu geladen (kein Obsidian-Neustart nötig) → **4/5**, genau Check 1 rot (`display: flex` statt `none`) — exakt der erwartete Befund am erwarteten Punkt, alle anderen vier Checks unbeeinflusst. Fix zurückgesetzt, `git diff` bestätigt leer, neu deployt/geladen → wieder **5/5**.

Vault-Zustand nach dem Lauf geprüft: `data.json` (`hideCacheFolder: true`, `embedHeight: null`) unverändert gegenüber vor dem Lauf, keine `_pls-gui-smoke.*`- Leftover-Dateien im Vault.

### 2026-08-18 — Obsidian 1.13.7, Plugin 0.1.2 — CDP-Brücke zentralisiert + Fixture-Vault

CDP-Brücke aus dem inline getragenen Nachbau auf den zentralen Import aus `tools/obsidian-cdp/` umgestellt (`attachTo` statt `Cdp.attach`, `pollUntil` statt dem renderer-seitigen `waitFor`). Baseline vor der Migration: 8/8 grün gegen `00_ProtoVault`.

Beim Verifizieren der Migration zusätzlich auf einen eigenen Fixture-Vault (`docs/images/fixture/`) umgestellt, weil sich `00_ProtoVault` in dieser Sitzung nicht zuverlässig nach vorn holen ließ (drei gleichzeitig offene Vault-Fenster, alle `document.visibilityState: hidden`, auch nach `Page.bringToFront` + `osascript activate` — vermutlich eine Eigenheit von Remote-/Fernsitzungen ohne durchgehenden Display-Fokus). Erster Lauf gegen den frischen Fixture-Vault: 5/8 grün, drei Fehlschläge — zwei davon der oben dokumentierte Cold-Start-Effekt (Cache-Ordner existiert noch nicht), einer ein echter Fixture-Mangel: `core-plugins.json` hatte `bookmarks` nicht explizit deaktiviert, wodurch Obsidians Standard-Lesezeichen-Panel eine zweite `.view-content`-Instanz vor der Haupt-Ansicht in den DOM setzte — Check 5 (`.view-content` als „eindeutig" vorausgesetzt) fand dadurch das falsche Element. Nach dem Fix (`bookmarks`, `properties`, `canvas` ergänzt) und einem zweiten Lauf: **8/8 grün**, identisch zur Baseline. `npm run gate` durchgehend grün.

### 2026-10-12 — Obsidian 1.14.4, Plugin 0.3.2 — Treiber in vier Zuständen

Baseline vor dem Umbau, ohne `PAPERLESS_URL`/`PAPERLESS_TOKEN`: Abbruch vor dem ersten Punkt ("keinen Server/Token in den Settings"), Exit 1, 12 Aufrufstellen nie erreicht. Nach dem Umbau (`createBilanz` mit 12 Soll-Punkten, `bereiteInstanzVor`, `requireVisible`, Pflicht-Port) ohne Gegenstelle: 9 grün · 0 rot · 0 übersprungen · 3 nichts gemessen (3–5), Exit 1. Mit dem Demo-Server als Gegenstelle: **12 grün · 0 rot · 0 übersprungen · 0 nichts gemessen**, Exit 0; Gegenprobe (Vorschau-Route des Demo-Servers auf 404): genau 3 und 5 rot („Server unreachable and no cached copy available“), Punkt 4 bleibt grün (die Höhe wird unabhängig vom Viewer gesetzt). Ein erster Lauf ohne die Cache-Ordner-Vorbedingung zeigte 1, 2, 2b rot ("Ordner-Element nicht im Explorer gefunden") — der dokumentierte Kaltstart-Effekt; mit der Vorbedingung grün.

## Abweichungen zur `3d-codeblocks`-Vorlage (Material für spätere Extraktion)

- **CDP-Brücke**: seit 2026-08-18 zentraler Import aus `tools/obsidian-cdp/` (`attachTo`, `pollUntil`), nicht mehr inline getragen — s. Durchlauf oben.
- **Kein Test-Content im Vault gesucht** — 3d-codeblocks sucht eine vorhandene `.glb` im Vault; paperless-storage legt Stub **und** Note selbst an (`_pls-gui-smoke.paperless`
  + `.md`), weil das Dokument über eine Server-ID kommt, nicht über einen Vault-Pfad. Braucht dafür `--doc <id>` statt `--model <pfad>`. needs einen erreichbaren Server; ohne Konfiguration bricht der Treiber früh mit einer eigenen Fehlermeldung ab (`plugin.configured`-Check), statt spät und unklar zu scheitern.
- **Kein `previousViewMode`-Pendant nötig**, aber zwei State-Variablen statt einer (`hideCacheFolder` UND `embedHeight`) — paperless-storage mutiert zwei unabhängige Settings während des Laufs, 3d-codeblocks nur eine (`viewMode`).
- **Ladesignal ist `.pdf-toolbar`, nicht `scrollHeight>clientHeight`** — 3d-codeblocks prüft WebGL-Canvas-Präsenz und CSS-Farbwerte, hat keine Analogie zu Obsidians "Container sitzt passgenau"-Verhalten. Für jedes Plugin, das Obsidians eingebauten PDF-Viewer über `embedRegistry` einbindet, ist `.pdf-toolbar` vermutlich das robustere generische Signal als ein Größenvergleich.
- **Neutral-Navigation vor jedem Ziel-`openFile()`** — nötig, weil ein bereits offenes Ziel-File seine Embeds nicht neu rendert. Bei 3d-codeblocks nicht nötig, weil dessen Smoke-Note bei jedem Lauf frisch erzeugt und nie mit `--keep` wiederverwendet über mehrere Läufe hinweg im selben Zustand offen war.
