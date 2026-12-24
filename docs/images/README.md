# Aufnahme-Vertrag — README-Bilder

Dieser Ordner hält die Bilder, die `README.md` und `README.de.md` einbetten. Diese Datei ist der **Vertrag** dafür (die Store-Aufnahmen stehen unten unter „Store listing“): welche Bilder es gibt, was jedes zeigen muss, in welcher Klasse es steht und wie man sie reproduzierbar neu aufnimmt. Geprüft wird er von `readme_lint.py` (`npm run shots:check`): Vertrag, Dateien und README-Einbettungen werden in alle Richtungen abgeglichen.

## Status

Stand 2026-09-26: die Standbilder stehen, aufgenommen in einer Zweitinstanz (Obsidian 1.14.2, Oberflächensprache Englisch, helles Theme) gegen den Demo-Server aus `scripts/demo-paperless.ts`. Die echte Test-Instanz wird für Bilder **nicht** benutzt: sie hält private Unterlagen, und jeder lesbare Titel ginge mit dem Repo um die Welt. Die Bilder zeigen deshalb erfundene Dokumente (*Acme Consulting*, *Jane Doe*); der Demo-Server spricht nur die Routen, die das Plugin braucht (Suche, Dokument, Vorschau und Download, Namen von Tags, Korrespondenten und Dokumenttypen).

Zwei Eingriffe des Treibers, die in den Bildern stecken und hier stehen, damit sie nicht als Auslieferungszustand gelesen werden: **Default embed height** ist für `offline-cache.png` auf 520 px gesetzt (eine A4-Seite ist sonst höher als das Fenster), und `settings.png` zeigt statt der Demo-Adresse `https://paperless.lan` — nur in der Darstellung, der gespeicherte Wert wird nicht angefasst. Das Einstellungsbild läuft mit dem Auslieferungszustand (Embed-Höhe leer).

## Bilder

| Datei | Klasse | Referenziert von | Muss zeigen |
|---|---|---|---|
| `hero-clip.webp` | hero-video | `README.md`, `README.de.md` | Der README-Clip aus clipwerk (`plugins/paperless-storage`, gebaut mit `bin/plugin-stueck paperless-storage`) aus der Sequenz `einfuegen` (§ Store listing; Aufnahme-Commit `f6cbbeb`, Paperless Storage 0.11.0, Obsidian 1.16.2): die Notiz **My bike** mit Cursor, **Paperless Storage: Insert document** in der Befehlspalette, `bike` im Suchfenster, Treffer **Bike invoice 2026**, **Loading document…**, die Rechnung als PDF in der Notiz. Die zwei Klick-Handlungen werden vorher angesagt. 1280 px breit, animiertes WebP. Nicht von `npm run shots` aufgenommen. |
| `insert-document.png` | feature | `README.md`, `README.de.md` (Usage) | Das Suchfenster des Befehls **Paperless Storage: Insert document** mit der Eingabe `2026` und vier Treffern (Titel, keine weiteren Spalten). Eng auf das Fenster beschnitten. |
| `offline-cache.png` | feature | `README.md`, `README.de.md` (Usage) | Dieselbe Notiz mit abgeschaltetem Server: über dem PDF steht **Server unreachable — showing cached copy.** — das Dokument bleibt lesbar. |
| `settings.png` | feature | `README.md`, `README.de.md` (Configuration) | Der ganze Einstellungen-Tab: Hilfe-Zeile; **File version** (Archive), **Default embed height** (leer, Platzhalter „Obsidian default“); **Cache folder**, **Hide cache folder** (an); **Server URL**, **Allow unencrypted on the home network** (aus), **API token** (maskiert), **Test connection**. |

## Einbettung

| Klasse | Einbettung | Grenze |
|---|---|---|
| `hero-video` | `width="800"`, zentriert, nach dem Kontextabsatz, zentrierte Unterschrift darunter | Querformat (H ≤ B) |
| `feature` | `width="820"` | H/B ≤ 1.6 |

## Reproduktion

Aufgenommen wird in einer **Zweitinstanz** auf eigenem Port; die reguläre Instanz (9222) bleibt unberührt. Ein Prozess-Neustart der Zweitinstanz ist gefahrlos, weil er nur sie trifft.

```bash
# 1. Vault aus dem Fixture bauen (Notizen, Stub, Konfiguration) + Demo-Zugangsdaten schreiben
npm run build && npm run shots -- --setup

# 2. Zweitinstanz: eigenes Profil, Sprache Englisch (obsidian.json UND localStorage "language"),
#    aktuelle obsidian-*.asar ins Profil, Vault in obsidian.json eintragen, dann starten
/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir="$UD" --remote-debugging-port=<port> &

# 3. Lock für den eigenen Port, aufnehmen, freigeben
python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label paperless-storage --intent "shots.ts" --exclusive focus --port <port> --ttl 600
npm run shots -- --port <port>            # alles; --only insert-document.png für eines
python3 ~/.claude/hooks/obsidian-cdp-lock.py release

# 4. Vertrag, Dateien und README abgleichen
npm run shots:check
```

Der Vault entsteht unter `$STAGING_VAULTS_DIR/paperless-storage` und ist jederzeit wegwerfbar: sein Inhalt kommt vollständig aus `fixture/`. Der Treiber bricht ab, wenn die Oberflächensprache nicht Englisch ist. Wird das Fenster nach dem ersten Lauf `visibilityState=hidden`, hilft ein Neustart der Zweitinstanz. Nach der Aufnahme steht im Vault die Demo-Adresse in `data.json`; für den GUI-Smoke gegen die echte Instanz `npm run smoke:gui -- --setup` neu fahren.

## UI-Strings (verbatim aus `src/`)

- Befehle (die Befehlspalette stellt „Paperless Storage: “ voran): **Insert document** · **Get text as note** (auch im Dateimenü einer `.paperless`-Datei) · **Synchronize document titles** · **Clear document cache** · **Versions of this file**
- Meldung im Embed: **Loading document…** · **Server unreachable — showing cached copy.**
- Einstellungen: **Server URL** · **API token** · **Cache folder** · **Hide cache folder** · **File version** (**Archive (searchable PDF)** / **Original**) · **Default embed height**

## Store listing

Aufnahmen für die Store-Bilder und den README-Clip, gebaut in clipwerk (`plugins/paperless-storage/`). Treiber: `scripts/listing.ts`, Ablage `out/listing/` (nicht im Git). Sie ändern nichts an den README-Bildern oben.

```bash
npm run build && npm run shots -- --setup
# Zweitinstanz mit eigenem Profil und Port, Lock, Arbeitsbaum committet (tools/obsidian-cdp/messlauf.sh mit RUNNER=listing)
npm run listing -- --port <port>            # --only einfuegen,ergebnis · --list nennt alle Motive
```

Dunkles Standard-Theme. Gegenstelle ist der Demo-Server mit den erfundenen Dokumenten aus `fixture/listing/dokumente.json` (PDF im Querformat, gesetzt wie ein einfaches Dokument: Titel, Datum, Linie, Posten, fette Schlusszeile); eine echte Instanz wird nicht benutzt. Der Treiber schreibt Notizen und Stubs aus `fixture/listing/` in den Vault, schaltet das Kernplugin „Command palette“ ein und stellt am Ende Vault, `data.json` und Kernplugin zurück. Ein Motiv ohne den erwarteten Zustand schreibt kein Bild und legt `fehler-<motiv>.png` ab.

| Motiv | Muss zeigen | Format |
|---|---|---|
| `einfuegen` (Sequenz, 800 × 316) | die Notiz mit Cursor, Palette mit „Insert document“, leeres Suchfenster, Treffer zu „bike“, „Loading document…“ unter der Embed-Zeile, die Rechnung in der Notiz unter „My bike“ und „Serviced in May:“ | Desktop |
| `ergebnis` | Notiz „My bike“ mit der Fahrradrechnung als PDF | beide |
| `vorher` | die Garantie als PDF im ganzen Blatt, ohne Reiter, bis zum Seitenende | Desktop |
| `nachher` | die Textnotiz aus „Get text as note“: Textblock, Eigenschaften eingeklappt | Desktop |
| `zeile` | Quelltext mit der Zeile `![[Warranty 2026.paperless]]` | Telefon |
| `pdf` | dieselbe Notiz in der Leseansicht mit dem PDF | Telefon |
| `suche` | Suchfenster mit „2026“ und drei Treffern über der Notiz „My bike“ | beide |
| `kachel-rechnung`, `kachel-garantie`, `kachel-miete` | je eine Notiz mit ihrem PDF, Titel des Dokuments ganz lesbar | beide |

Eingriffe des Treibers, die in den Aufnahmen stecken:

- **Embed-Höhe:** `einfuegen` läuft mit **Default embed height** 185, die Standbilder mit der Vorgabe (leer). Ohne feste Höhe scrollt Obsidians PDF-Betrachter nach dem Laden die Notiz bis zur Seite, Überschrift und Satz wären aus dem Bild. In den Standbildern scrollt der Treiber die Notiz danach an den Anfang zurück, wie mit dem Scrollrad.
- **Wartezeit:** `einfuegen` misst zuerst in einem Durchgang ohne Bilder die Zeit vom Klick bis zum gezeichneten PDF (`herkunft.wartezeit_ms`). In der Aufnahme hält der Demo-Server die Datei zurück, bis das Bild mit „Loading document…“ gemacht ist. Wie lange der Clip dieses Bild zeigt, legt clipwerk fest; die Bildunterschrift nennt den gemessenen Wert und dass gegen einen lokalen Demo-Server aufgenommen wurde.
- **Suche:** Der Demo-Server vergleicht Wortteile im Titel, paperless sucht im Volltext. Deshalb gibt es keine Zwischenstände beim Tippen.

Die Hochbilder stammen aus der Emulation. „Get text as note“, Einfügen und Befehlspalette sind am Telefon nicht belegt; keine mobile Aufnahme zeigt ein Ergebnis davon (`suche-mobil` zeigt nur das Suchfenster).
