# paperless-storage — AGENTS.md

Obsidian-Plugin, das Dokumente aus einer **paperless-ngx**-Instanz nativ in Notizen einbettet: `![[Mietvertrag.paperless]]` zeigt das PDF im Lesefluss, geladen per API-Token statt über öffentliche Share-Links.

**Stand 0.8.0, im Community Store; `minAppVersion` 1.15.1.** Das Plugin bettet paperless-Dokumente per `![[…paperless]]` (embedRegistry-Adapter) und als eigene FileView ein, hat einen lokalen Cache mit konfigurierbarem, ausblendbarem Cache-Ordner, die Befehle "Insert document", "Clear document cache" und "Synchronize document titles" sowie einen deklarativen Settings-Tab mit Hilfe-Zeile. Der GUI-Smoke (`npm run smoke:gui -- --port <port>`, `docs/SMOKE.md`) fährt in einer Zweitinstanz und zählt in vier Zuständen; ohne Zugang fährt er gegen den Demo-Server (`scripts/demo-paperless.ts`), mit `--echt` (macOS-Schlüsselbund) gegen die echte Instanz; die Abschlusszeile nennt die Gegenstelle.

**Befehle am Obsidian-CLI seit 0.8.0, am echten CLI bewiesen (60/60, 2026-12-04).** `status`, `search`, `sync-titles` (nur Vorschau), `create-stub`, `clear-cache`; Anbindung im Kit unter `src/apps/paperless-storage/obsidian/cli.ts`. Gegen die echte paperless-Instanz sind an der regulären App `search` und `sync-titles` (Vorschau) gelaufen (2026-12-08), die übrigen drei nicht.

## Aufbau (seit Welle 41)

Der Code liegt vollständig im Kit: `obsidian-kit` `src/apps/paperless-storage/` (`core/` rein, `obsidian/` Controller, Einbettung, FileView, Cache, Befehle, Settings-Tab; `strings.ts`, `styles.ts`), Fachtests unter `obsidian-kit` `tests/apps/paperless-storage/`. Hier bleiben `src/obsidian/main.ts` (ruft `mountPaperlessStorage`), Manifest, `styles.css` (Kopie von `PAPERLESS_STORAGE_CSS`, `tests/main.test.ts` vergleicht), Verdrahtungstests, GUI-Smoke, Demo-Server, Lab-Skript, Doku und Release. Eine Fachänderung ist: Kit-Branch, Kit-Gate, Kit-Tag, Pin in `tools/kit-sync.json` heben, neu vendorn, Gate und Smoke hier. `src/vendor/` wird nie von Hand geändert.

## Vor dem Anfangen lesen

| Was | Wo |
|---|---|
| Design, Pläne und Spikes | Specs und Pläne liegen im Vault-Cockpit unter `_SDD/` (CORE-META-14): `2026-08-05-paperless-storage-design.md`, `2026-08-05-paperless-storage-phase-1.md` |
| Dach-Konventionen (**verbindlich**) | `../../AGENTS.md`, `../../UI-STANDARD.md`, `../../REGISTRY.md` |
| Globale Standards | `../../../workspace/_docs/CONVENTIONS.md` (PROF-OBS-Regeln) — maintainer-lokal, nicht Teil dieses Repos |

**Kit-first-Regel:** Vor dem Lösen eines Problems `../../REGISTRY.md` und `../obsidian-kit/README.md` prüfen — ist es in einem Nachbar-Plugin schon gelöst, wird die bestehende Lösung übernommen. Nach dem Lösen eines nicht-trivialen Problems: Registry-Eintrag ergänzen.

## Das Gate (Spike, beantwortet)

Der Entwurf hing zu Beginn (August 2026) an einer **ungemessenen** Annahme:

> Lässt sich Obsidians nativer PDF-Viewer aus einem `embedRegistry`-Adapter heraus auf eine Cache-Datei im Vault ansetzen?

Beantwortet: ja, der Viewer trägt (GUI-Smoke Punkt 3 seit 2026-08-06 grün gegen die echte Instanz), `isDesktopOnly` steht im Manifest auf `false`. Fällt Punkt 3 künftig rot, ist das ein Befund an dieser Annahme, kein Treiberfehler.

## Was dieses Plugin von den Nachbarn unterscheidet

- **Es spricht mit einem fremden Server.** Damit gilt CORE-TEST-02 scharf: Ein Lauf gegen die echte Instanz ist Pflicht, bevor ein Pfad als abgesichert gilt, und das Werkzeug gehört getrackt ins Repo (`scripts/paperless-lab.ts`, Aufgabe 8). Ein gemockter paperless-Server verbirgt genau das, wofür es die Gegenstelle gibt.
- **Es nutzt eine inoffizielle API** (`app.embedRegistry`). Immer mit Feature-Detection — Registrierung und PDF-Viewer-Aufruf trägt das Kit-Modul `obsidian/file-embed`, nicht neu erfinden.
- **Es geht in den Community-Store.** Keine Pfade, Ordnernamen oder Annahmen aus dem Pallas-Vault im Code. Der Cache-Ordner heißt per Default `_paperless-storage/` im Vault-Root und ist konfigurierbar (Muster: `vim-dojo`, `missionFolder: '_neurovim/'`).
- **Kit wird gevendored, nie als npm-Dependency eingebunden** — eine git-Dependency auf `git.jkaindl.de` könnten weder Store-Nutzer noch die GitHub-CI auflösen.

## Test-Instanz

`https://paperless.jkaindl.de` (paperless-ngx v3.0.5). Zugangsdaten im Passwort-Manager; API-Token in der paperless-Oberfläche erzeugen. Das Lab-Skript liest `PAPERLESS_URL` und `PAPERLESS_TOKEN` aus der Umgebung — **keine Adresse und kein Token in den Code.** Der GUI-Smoke nimmt den Zugang mit `--echt` aus dem macOS-Schlüsselbund (`scripts/smoke-zugang.ts`, `docs/SMOKE.md` § Gegenstelle) oder aus denselben Variablen und hält ihn nur im Speicher: weder der getrackte Fixture-Vault noch die `data.json` des Staging-Vaults bekommen ihn.

Server-Betrieb, Backup und Ressourcenlage sind hier nicht Thema; sie stehen maintainer-lokal in der Server-Doku von paperless-ngx und im Vault-Hub zu paperless-ngx.

## Sprache

Prosa, Kommentare und Commit-Messages **Deutsch**; nutzersichtbare Strings **Englisch** (EN kanonisch, DE daneben — PROF-OBS-07).
