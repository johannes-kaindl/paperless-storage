# Paperless Storage

**Dokumente aus deiner [paperless-ngx](https://docs.paperless-ngx.com/)-Instanz direkt in Notizen einbetten — im Lesefluss, nicht über einen Link.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/paperless-storage?label=release)](https://github.com/johannes-kaindl/paperless-storage/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20Desktop%20%26%20Mobil-7c3aed)

> [🇬🇧 English](https://github.com/johannes-kaindl/paperless-storage/blob/main/README.md) · 🇩🇪 Deutsch

> **Hinweis:** Diese Übersetzung folgt der englischen README. Bei Abweichungen gilt die englische Fassung.

paperless-ngx kann öffentliche Freigabe-Links für ein Dokument erzeugen, aber so ein Link kennt keine Anmeldung — wer die URL hat, hat das Dokument, und sie stünde im Klartext in deiner Notiz (und in der Git-Historie deines Vaults). Für Steuerunterlagen, Verträge oder Arztbriefe ist das der falsche Handel. Dieses Plugin holt Dokumente stattdessen mit deinem **API-Token** so steht in deiner Notiz nur die Einbettung einer kleinen Stub-Datei, und es gibt keinen öffentlichen Link. Von jedem angezeigten Dokument liegt eine Kopie im Cache im Vault.

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/hero-clip.webp" width="800" alt="In der Notiz „My bike“ wird über die Befehlspalette „Paperless Storage: Dokument einfügen“ (im Bild „Insert document“) ausgeführt, „bike“ getippt und der Treffer „Bike invoice 2026“ gewählt. Nach „Dokument wird geladen…“ (im Bild „Loading document…“) steht die Fahrradrechnung als PDF in der Notiz."></p>

<p align="center"><b>Dokument einfügen</b> (im Clip „Insert document“) ausführen, ein Wort tippen und den Treffer wählen: Das Dokument erscheint als PDF direkt in der Notiz. Aufgenommen gegen einen lokalen Demo-Server mit erfundenen Dokumenten; das Laden dauerte dort rund 0,5 s.</p>

## Features

- **PDF-Einbettung in der Notiz** — `![[Mietvertrag.paperless]]` rendert das Dokument direkt in der Notiz, über Obsidians eigenen PDF-Betrachter (scrollbar, zoombar, kein mitgelieferter Renderer).
- **Befehl „Dokument einfügen“** (Befehlspalette, bei geöffneter Notiz) öffnet eine Suche über deine paperless-Bibliothek und setzt die Einbettung an der Cursorposition ein.
- **Text als Notiz holen** (Befehl oder Dateimenü einer `.paperless`-Datei) legt eine Notiz mit dem von paperless erkannten Text an, dazu Schlagworte, Korrespondent, Dokumenttyp und Datum als Eigenschaften. Ein weiterer Lauf aktualisiert die Notiz; hast du sie geändert, wirst du vorher gefragt. Das Konto braucht Leserechte für Dokumente und, damit die Namen erscheinen, für Schlagworte, Korrespondenten und Dokumenttypen. Der Text liegt danach als Klartext in deinem Vault und damit in Sync, Sicherungen und Suchindex; vor dem Überschreiben wird der bisherige Stand im Plugin-Ordner gesichert, „Stände dieser Datei anzeigen“ holt ihn zurück.
- **In eigenem Tab öffnen** — ein Klick auf eine `.paperless`-Datei im Dateibaum öffnet das Dokument wie jede andere Datei, nicht nur als Einbettung.
- **Titel-Abgleich** — der Befehl „Dokumenttitel abgleichen“ benennt Stub-Dateien nach dem aktuellen Dokumenttitel auf dem Server um.
- **Lokaler Cache** — heruntergeladene PDFs liegen im Vault, ein einmal geöffnetes Dokument bleibt also offline lesbar; ein Befehl leert den Cache bei Bedarf.
- **API-Token statt öffentlicher Links** — nichts verlässt deinen Vault und deine eigene paperless-Instanz.

## Voraussetzungen

- **Obsidian 1.16.2+**, Desktop und Mobil (`isDesktopOnly: false` — das Plugin cacht über die Vault-API, schickt Anfragen mit deinem API-Token am Desktop über Nodes `https`/`http` (damit eine Weiterleitung auf einen anderen Server das Token nicht mitnimmt; ein System-Proxy wird dort nicht benutzt) und mobil über Obsidians `requestUrl`, das Weiterleitungen selbst folgt und das Token an den anderen Server weitergeben kann, und zeigt Dokumente im eingebauten PDF-Betrachter).
- Eine erreichbare **paperless-ngx**-Instanz und ein **API-Token** dafür (in den Einstellungen von paperless selbst anzulegen).

## Installation

### Community-Plugins

Einstellungen → Community-Plugins → Durchsuchen → „Paperless Storage“ → Installieren → Aktivieren.

### Von Hand

`main.js`, `manifest.json` und `styles.css` aus dem [neuesten Release](https://github.com/johannes-kaindl/paperless-storage/releases) herunterladen, nach `<vault>/.obsidian/plugins/paperless-storage/` kopieren und das Plugin aktivieren.

### BRAT (Beta)

`johannes-kaindl/paperless-storage` in [BRAT](https://github.com/TfTHacker/obsidian42-brat) eintragen.

### Aus dem Quelltext

```bash
git clone https://git.jkaindl.de/jkaindl/paperless-storage
cd paperless-storage && npm install && npm run build
# main.js manifest.json styles.css nach <vault>/.obsidian/plugins/paperless-storage/ kopieren
```

## Verwendung

1. **Einstellungen → Paperless Storage** öffnen und Server-URL sowie API-Token eintragen.

   > **Server über `http` erreichbar?** Über unverschlüsseltes `http` geht der Token nur an diesen Rechner (`localhost`). Für einen Server im eigenen Heimnetz den Schalter **Unverschlüsselt im Heimnetz erlauben** einschalten (ab Werk aus; er steht in den Einstellungen des Plugins und gilt deshalb auch auf anderen Geräten, die sie bekommen); ohne ihn schickt das Plugin den Token nicht. Wo möglich `https` verwenden.

2. **Paperless Storage: Dokument einfügen** aus der Befehlspalette ausführen, in der paperless-Bibliothek suchen und die Einbettung an der Cursorposition einsetzen.
3. Die Einbettung lädt das Dokument beim ersten Anzeigen herunter und legt es im Cache ab; danach rendert sie aus dem Cache, auch offline. Wurde das Dokument in paperless ersetzt oder neu verarbeitet, holt die nächste Anzeige die neue Fassung von selbst (das Plugin merkt sich die Prüfsumme des Dokuments neben dem gecachten PDF); **Dokument-Cache leeren** erzwingt einen frischen Download.
4. Ein Klick auf eine `.paperless`-Datei im Dateibaum öffnet sie in einem eigenen Tab, genau wie eine native Datei.
5. **Dokumenttitel abgleichen** benennt Stub-Dateien nach ihrem aktuellen Titel auf dem Server um.
6. **Dokument-Cache leeren** entfernt nur, was das Plugin selbst gecacht hat: `<id>.pdf` und `<id>-original.pdf` direkt im Cache-Ordner, neben denen ihre Prüfsummen-Datei liegt (`<id>.json`, `<id>-original.json`), samt diesen Dateien. Alles andere bleibt, auch eigene PDFs, ebenso eines, das wie ein gecachtes Dokument heißt. Ein gecachtes PDF ohne Prüfsummen-Datei (von einer früheren Version gecacht und seither nicht neu geladen, oder nach dem Cachen verändert) bleibt ebenfalls.

   Liegt an der Stelle eines gecachten Dokuments eine Datei, die das Plugin nicht angelegt hat, und weicht ihr Inhalt vom Download ab, überschreibt das Plugin sie nicht: Es benennt sie in `<name> (kept).pdf` um (`<name> (kept 2).pdf` und so weiter), meldet das in einem Hinweis und cacht dann das Dokument. Das passiert auch, wenn ein synchronisierter Vault das PDF, aber nicht seine Prüfsummen-Datei mitbringt (prüfe, ob dein Sync `.json`-Dateien überträgt) und das Dokument seither in paperless geändert wurde.

### So sieht es aus

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/insert-document.png" width="820" alt="Das Suchfenster von „Dokument einfügen“ mit vier Treffern für die Eingabe 2026">

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/offline-cache.png" width="820" alt="Dieselbe Notiz bei abgeschaltetem Server: ein Hinweis über dem PDF nennt die fehlende Verbindung und zeigt die gecachte Fassung">

### Zum Umbenennen

Obsidian zeigt beim Umbenennen einer `.paperless`-Datei seinen eigenen Dialog „Interne Links aktualisieren?" — auch beim Titel-Abgleich oben, und auch dann, wenn in Obsidians Einstellungen „Links immer aktualisieren" aktiv ist. Grund ist, dass `.paperless` eine nicht registrierte Dateiendung ist. Wirkt ein Umbenennen-Befehl wie eingefroren, lohnt der Blick auf diesen Dialog.

### Konfiguration

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/settings.png" width="820" alt="Der Einstellungen-Tab von Paperless Storage in drei Gruppen: Dokumente (im Bild „Documents“: Dateiversion, Standard-Höhe), Ablage („Storage“: Cache-Ordner, Schalter zum Ausblenden) und Verbindung („Connection“: Server-URL, Schalter „Unverschlüsselt im Heimnetz erlauben“, maskierter API-Token mit Zeigen-Knopf, „Verbindung testen“)">

Die Einstellungen sind in **Dokumente** (im Bild „Documents“), **Ablage** („Storage“) und **Verbindung** („Connection“) gegliedert. **Verbindung testen** („Test connection“) am Ende der letzten Gruppe zeigt das Ergebnis unter der Zeile.

| Einstellung (in Klammern wie im Bild) | Wirkung | Standard |
|---|---|---|
| Dateiversion („File version“) | Welche Fassung eingebettet und gecacht wird — das durchsuchbare Archiv-PDF oder die Originaldatei. | Archiv |
| Standard-Höhe für Einbettungen („Default embed height“) | Feste Höhe in Pixeln für eingebettete Dokumente; leer lassen, damit Obsidian selbst skaliert. | *(leer)* |
| Cache-Ordner („Cache folder“) | Vault-Ordner, in dem heruntergeladene PDFs liegen. | `_paperless-storage/` |
| Cache-Ordner im Datei-Explorer ausblenden („Hide cache folder in the file explorer“) | Blendet den Cache-Ordner im Dateibaum aus (er bleibt ein normaler, synchronisierbarer Ordner — nur die Anzeige wird unterdrückt). | an |
| Server-URL („Server URL“) | Basis-URL deiner paperless-ngx-Instanz. | *(leer)* |
| Unverschlüsselt im Heimnetz erlauben („Allow unencrypted on the home network“) | Schickt den API-Token auch über `http` an andere Rechner. Er geht dann unverschlüsselt über das Netz, jeder im selben Netz kann ihn mitlesen. | aus |
| API-Token („API token“) | Token für diese Instanz, in paperless selbst angelegt. Liegt im Schlüsselbund von Obsidian auf diesem Gerät unter einem eigenen Eintrag für diesen Vault, zwei Vaults auf einem Telefon teilen oder überschreiben sich den Token also nicht (auf jedem Gerät neu eingeben). Ein mit einer früheren Version eingetragener Token wird übernommen; der alte Schlüsselbund-Eintrag bleibt. Der Token gilt für den Server, für den er eingegeben wurde. Nimmt der Schlüsselbund ihn nicht an, bleibt er im Klartext in der `data.json` des Plugins, und die Einstellungsseite sagt das. | *(leer)* |

## Kommandozeile

Das Plugin ergänzt Befehle am Kommandozeilen-Werkzeug von Obsidian (ab Obsidian 1.12.2, Desktop; in den allgemeinen Einstellungen von Obsidian einschalten). Aufruf `obsidian <befehl>`, gegen die laufende App, Antworten auf Englisch. Für einen Vault, der nicht der Standard-Vault ist, gehört `vault=<Name>` **vor** den Befehl, sonst kommt `Error: Command … not found`. Der Exit-Code von `obsidian` ist auch bei Fehlern 0: Ein Fehler ist eine Zeile `Error: …` auf der Standardausgabe oder mit `format=json` eine Antwort mit `"ok": false`.

| Befehl | Parameter | Wirkung |
|---|---|---|
| `paperless-storage:status` | | Nennt die Befehle und den Stand: eingerichtet oder nicht, ob Server-URL und Token hinterlegt sind (ja oder nein, nie die Werte), Cache-Ordner, „Cache-Ordner im Datei-Explorer ausblenden“, Dateiversion, Zahl der `.paperless`-Dateien und der gecachten PDFs |
| `paperless-storage:search` | `query=` (Pflicht), `limit=` (1 bis 20, Standard 20) | Liest: ID und Titel von Dokumenten auf deinem Server, wie die Suche von **Dokument einfügen** |
| `paperless-storage:sync-titles` | genau eines von `folder=`, `all`; `dry-run` | **Nur Vorschau** von **Dokumenttitel abgleichen**: welche Dateien umbenannt würden. Ein echter Lauf antwortet `needs-review`; umbenannt wird in der App |
| `paperless-storage:create-stub` | `path=` oder `file=` (eine Notiz), `id=`, `title=` (beide Pflicht); `dry-run` | Legt die `.paperless`-Datei zu einem Dokument neben die Notiz |
| `paperless-storage:clear-cache` | `delete`; `dry-run` | Der Befehl **Dokument-Cache leeren**. Ohne `delete` wird nichts entfernt, die Antwort zeigt, was entfernt würde |

`path=` ist ein genauer Pfad ab der Vault-Wurzel, `file=` wird wie ein Wikilink aufgelöst, `folder=` nennt einen Ordner, `all` ist der ganze Vault. `format=json` liefert die Antwort für Skripte. Keine Antwort enthält den API-Token oder die Server-Adresse; Dokumenttitel von deinem Server stehen in Antworten.

```text
$ obsidian paperless-storage:search query=lease limit=2
Showing 2 documents for "lease" on the paperless server; matches on the server: 41.
#1 Lease Agreement 2026
#2 (no title)
```

```text
$ obsidian paperless-storage:sync-titles folder=attic dry-run
(dry run, nothing written) Would rename 1 stub in folder attic to the titles on the server (1 of 2 documents answered); 1 document is not on the server.
attic/Old Bill.paperless -> attic/New Bill.paperless (title "Old Bill" -> "New Bill")
0 notes link to what would be renamed; Obsidian updates those links
not on the server (404): #404
```

Die folgenden Antworten sind auf die tragenden Felder gekürzt:

```text
$ obsidian paperless-storage:create-stub path=shelf/Link.md id=9 "title=Insurance Policy" format=json
{"ok":true,"effect":"created","paths":["shelf/Insurance Policy.paperless"],"data":{"note":"shelf/Link.md","id":9,"exists":false,"embed":"![[Insurance Policy.paperless]]", …}, …}

$ obsidian paperless-storage:clear-cache format=json
{"ok":false,"error":{"code":"refused","message":"\"paperless-storage:clear-cache\" runs only with the switch delete; it would do this: Would move 3 files (2 PDFs) from the cache folder \"_paperless-storage\" to the trash.", …}, …}
```

- **Warten:** `search` schickt eine Anfrage und wartet bis zu 30 Sekunden. `sync-titles` fragt den Server Dokument für Dokument und wartet **bis zu 240 Sekunden**; danach endet der Befehl mit einem Fehler und ohne Liste (mit `folder=` einengen). Lehnt der Server den Token für jedes Dokument ab oder ist er gar nicht erreichbar, endet der Befehl als Fehler; einzelne Dokumente, die nicht geprüft werden konnten, zählt die Antwort.
- **`create-stub`** schreibt nur die `.paperless`-Datei, nie die Notiz: Die Antwort nennt die Einbettung, die dort hingehört (`data.embed`). Gibt es im Vault schon eine `.paperless`-Datei zu dieser ID, wird nichts angelegt und die Antwort nennt sie. Der Server wird nicht gefragt, `id=` und `title=` gelten wie angegeben (die Suche zeigt beide).
- **`clear-cache`** entfernt nur, was das Plugin selbst gecacht hat: `<id>.pdf` und `<id>-original.pdf` direkt im Cache-Ordner aus den Einstellungen, neben denen ihre Prüfsummen-`.json`-Datei liegt, samt diesen Dateien. Alles andere bleibt (eigene PDFs, auch mit solchem Namen, andere `.json`-Dateien, Unterordner). Gelöscht wird so, wie Obsidian eingestellt ist (Papierkorb des Systems, Ordner `.trash` oder endgültig).
- **`sync-titles`** schreibt von der Kommandozeile aus nichts. Wendest du den Abgleich in der App an, zieht das Umbenennen auch die Links in anderen Notizen nach (`data.linked_from` zählt diese Notizen) und bewahrt die früheren Namen und Inhalte im Plugin-Ordner auf.

## Funktionsweise

Eine `.paperless`-Stub-Datei (eine kleine JSON-Datei mit der Dokument-ID) ist eine echte Datei in deinem Vault — sie bekommt Backlinks, taucht im Graph auf und funktioniert mit der Autovervollständigung wie jede andere Datei. Gerendert wird sie über einen Adapter an Obsidians (undokumentierter) `embedRegistry`: die Dokumentbytes werden mit deinem API-Token von paperless-ngx geholt, im Vault gecacht und Obsidians eigenem PDF-Betrachter übergeben — dieses Plugin bringt keinen eigenen PDF-Renderer mit. Architektur: [`AGENTS.md`](AGENTS.md).

## Dokumentation

- [Doku-Index (Deutsch)](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.de.md)
- [Erste Schritte](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.de.md#erste-schritte) — von der Installation bis zum ersten eingebetteten Dokument
- [Fehlerbehebung](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.de.md#fehlerbehebung) — Meldungen, Ursachen, Abhilfe

## Mitwirken

Issues auf [GitHub](https://github.com/johannes-kaindl/paperless-storage/issues); die kanonische Quelle ist [git.jkaindl.de](https://git.jkaindl.de/jkaindl/paperless-storage). Das Projekt ist testgetrieben (`npm test`, `npm run gate`); der weitere Entwicklungs-Workflow steht in [`AGENTS.md`](AGENTS.md).

## Lizenz

- **Code:** AGPL-3.0-or-later ([`LICENSE`](LICENSE)).
- **Doku/Text:** CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

Copyright © 2026 Johannes Kaindl.
