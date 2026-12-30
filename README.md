# Paperless Storage

**Embed documents from your [paperless-ngx](https://docs.paperless-ngx.com/) instance directly in your notes — read in the flow of your writing, not through a link.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/paperless-storage?label=release)](https://github.com/johannes-kaindl/paperless-storage/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

> 🇬🇧 English · [🇩🇪 Deutsch](https://github.com/johannes-kaindl/paperless-storage/blob/main/README.de.md)

paperless-ngx can generate public share links for a document, but a link like that has no login — anyone who has the URL has the document, and it would sit in plain text in your note (and in your vault's git history). For tax records, contracts, or medical paperwork that's the wrong trade-off. This plugin embeds documents by fetching them with your **API token** instead, so your note holds only an embed of a small stub file and no public link exists. A copy of each document you display is cached in the vault.

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/hero-clip.webp" width="800" alt="In the note “My bike”, “Paperless Storage: Insert document” is run from the command palette, “bike” is typed and the hit “Bike invoice 2026” is picked. After “Loading document…” the bike invoice appears as a PDF in the note."></p>

<p align="center">Run <b>Insert document</b>, type a word and pick the match: the document appears as a PDF right in the note. Recorded against a local demo server with invented documents; loading took about 0.5 s there.</p>

## Features

- **Inline PDF embeds** — `![[Mietvertrag.paperless]]` renders the document right in the note, using Obsidian's own PDF viewer (scrollable, zoomable, no bundled renderer).
- **Insert document** command (command palette, while a note is open) opens a search modal over your paperless library and inserts an embed at the cursor.
- **Get text as note** (command, or the file menu of a `.paperless` file) creates a note with the text paperless recognized, plus tags, correspondent, document type and date as properties. Running it again updates the note; if you changed it, you are asked first. The account needs view rights for documents, and for tags, correspondents and document types to include their names. Fetching text stores the document's content in your vault as plain text, so it is covered by your sync, backups and search index; before a note is overwritten, its previous version is kept in the plugin folder, and “Versions of this file” restores it.
- **Move to paperless** (command, or the file menu of a PDF) uploads the PDF, waits for the document number, compares the stored original byte for byte, changes links and embeds to a `.paperless` file and only then moves the PDF to the `.trash` folder of the vault. It keeps the PDF while any note, canvas or base file still names it, and tells you which. The account needs the rights to add documents (`add_document`) and to view tasks (`view_paperlesstask`). The command sends the whole file to your paperless server.
- **Open in a full pane** — clicking a `.paperless` file in the file explorer opens the document like any other file, not just as an embed.
- **Title synchronization** — the **Synchronize document titles** command renames stub files to match the current document title on the server.
- **Local caching** — downloaded PDFs are cached in the vault, so a document stays readable offline once it has been opened; a command clears the cache on demand.
- **API-token auth, not public links** — nothing is shared outside your vault and your own paperless instance.

## Requirements

- **Obsidian 1.16.2+**, desktop and mobile. The plugin caches through the vault API, sends requests with your API token on desktop over Node's `https`/`http` (so that a redirect to another server cannot take the token along; a system proxy is not used there) and on mobile over Obsidian's `requestUrl`, which follows redirects itself and can pass the token on to the other server, and displays documents in Obsidian's built-in PDF viewer — all of which exist on mobile too.
- A reachable **paperless-ngx** instance and an **API token** for it (created under paperless' own settings).

## Install

### Community plugins

Settings → Community plugins → Browse → "Paperless Storage" → Install → Enable.

### Manual

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/johannes-kaindl/paperless-storage/releases) and copy them into `<vault>/.obsidian/plugins/paperless-storage/`, then enable the plugin.

### BRAT (beta)

Add `johannes-kaindl/paperless-storage` in [BRAT](https://github.com/TfTHacker/obsidian42-brat).

### From source

```bash
git clone https://git.jkaindl.de/jkaindl/paperless-storage
cd paperless-storage && npm install && npm run build
# copy main.js manifest.json styles.css into <vault>/.obsidian/plugins/paperless-storage/
```

## Usage

1. Open **Settings → Paperless Storage** and enter your server URL and API token.

   > **Server reached over `http`?** The token goes over unencrypted `http` only to this computer (`localhost`). For a server in your home network, turn on **Allow unencrypted on the home network** (off by default; it is stored with the plugin settings, so it also applies on other devices that receive them); without it, the plugin does not send the token. Use `https` where you can.

2. Run **Paperless Storage: Insert document** from the command palette to search your paperless library and insert an embed at the cursor.
3. The embed downloads and caches the document on first view; after that it renders from the local cache, also offline. When the document was replaced or reprocessed in paperless, the next display fetches the new version on its own (the plugin remembers the document's checksum next to the cached PDF); **Clear document cache** forces a fresh download.
4. Click a `.paperless` file in the file explorer to open it full-pane, exactly like a native file.
5. Run **Synchronize document titles** to rename stub files to match their current title on the server.
6. **Clear document cache** removes only what the plugin itself cached: `<id>.pdf` and `<id>-original.pdf` directly in the cache folder that have their checksum file (`<id>.json`, `<id>-original.json`) next to them, together with those files. Everything else stays, your own PDFs included, also one named like a cached document. A cached PDF without its checksum file (cached by an earlier version and not loaded since, or changed after it was cached) stays too.

   If a file the plugin did not create is in the place of a cached document and its content differs from the download, the plugin does not overwrite it: it renames it to `<name> (kept).pdf` (`<name> (kept 2).pdf` and so on), tells you in a notice and then caches the document. This also happens when a synced vault carries the PDF but not its checksum file (check that your sync includes `.json` files) and the document was changed in paperless since.

### What it looks like

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/insert-document.png" width="820" alt="The Insert document search window with four results for the query 2026">

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/offline-cache.png" width="820" alt="The same note with the server switched off: a notice above the PDF says the server is unreachable and the cached copy is shown">

### A note on renaming

Obsidian shows its own "Update internal links?" confirmation dialog when a `.paperless` file gets renamed (including via the title-sync command above) — this happens because `.paperless` is an unregistered file extension, and it happens even with "Always update links" enabled in Obsidian's own settings. If a rename command appears to hang, check for that dialog.

### Configuration

<img src="https://raw.githubusercontent.com/johannes-kaindl/paperless-storage/main/docs/images/settings.png" width="820" alt="The Paperless Storage settings tab in three groups: Documents (file version, default embed height), Storage (cache folder, hide cache folder toggle) and Connection (server URL, the switch Allow unencrypted on the home network, masked API token with a show button, Test connection)">

The settings are grouped as **Documents**, **Storage** and **Connection**. **Test connection**, at the end of the last group, shows its result below the row.

| Setting | Effect | Default |
|---|---|---|
| File version | Which version of the document to embed and cache — the searchable archive PDF, or the original file. | Archive |
| Default embed height | Fixed height (in pixels) for embedded documents; leave empty to let Obsidian size the embed itself. | *(empty)* |
| Cache folder | Vault folder where downloaded PDFs are cached. | `_paperless-storage/` |
| Hide cache folder in the file explorer | Hides the cache folder in the file explorer (it stays a normal, syncable folder — only the display is suppressed). | on |
| Server URL | Base URL of your paperless-ngx instance. | *(empty)* |
| Allow unencrypted on the home network | Also sends the API token over `http` to other computers. The token then travels unencrypted and anyone on the network can read it. | off |
| API token | Token for that instance, created under paperless' own settings. Stored in Obsidian's keychain on this device under an entry of its own for this vault, so two vaults on one phone do not share or overwrite each other's token (enter it again on each device). A token set up with an earlier version is taken over; the old keychain entry stays. The token belongs to the server it was entered for. If the keychain refuses the token, it stays in the plugin's `data.json` as plain text, and the settings page says so. | *(empty)* |

## Command line

The plugin adds commands to Obsidian's command line interface (Obsidian 1.12.2 or later, desktop; switch it on in Obsidian's general settings). They run as `obsidian <command>`, work against the running app and answer in English. For a vault that is not the default one, put `vault=<name>` **in front of** the command, else the answer is `Error: Command … not found`. The exit code of `obsidian` is 0 even for errors: an error is a line `Error: …` on standard output, or with `format=json` an answer with `"ok": false`.

| Command | Parameters | What it does |
|---|---|---|
| `paperless-storage:status` | | Lists the commands and the state: set up or not, whether a server URL and a token are stored (yes or no, never the values), cache folder, "hide cache folder", file version, number of `.paperless` files and of cached PDFs |
| `paperless-storage:search` | `query=` (required), `limit=` (1 to 20, default 20) | Reads: id and title of documents on your server, like the search of **Insert document** |
| `paperless-storage:sync-titles` | exactly one of `folder=`, `all`; `dry-run` | **Preview only** of **Synchronize document titles**: which files would be renamed. A real run answers `needs-review`; renaming stays in the app |
| `paperless-storage:create-stub` | `path=` or `file=` (a note), `id=`, `title=` (both required); `dry-run` | Creates the `.paperless` file for a document next to the note |
| `paperless-storage:clear-cache` | `delete`; `dry-run` | The command **Clear document cache**. Without `delete` nothing is removed and the answer shows what would be |

`path=` is an exact path from the vault root, `file=` is resolved like a wikilink, `folder=` names a folder, `all` is the whole vault. `format=json` gives the answer for scripts. No answer carries your API token or the server address; document titles from your server do appear in answers.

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

The answers below are shortened to the fields that carry the result:

```text
$ obsidian paperless-storage:create-stub path=shelf/Link.md id=9 "title=Insurance Policy" format=json
{"ok":true,"effect":"created","paths":["shelf/Insurance Policy.paperless"],"data":{"note":"shelf/Link.md","id":9,"exists":false,"embed":"![[Insurance Policy.paperless]]", …}, …}

$ obsidian paperless-storage:clear-cache format=json
{"ok":false,"error":{"code":"refused","message":"\"paperless-storage:clear-cache\" runs only with the switch delete; it would do this: Would move 3 files (2 PDFs) from the cache folder \"_paperless-storage\" to the trash.", …}, …}
```

- **Waiting:** `search` sends one request and waits up to 30 seconds. `sync-titles` asks the server for one document after the other and waits **up to 240 seconds**; after that it ends with an error and gives no list (narrow it with `folder=`). If the server rejects the token for every document or cannot be reached at all, the command ends as an error; single documents that could not be checked are counted in the answer.
- **`create-stub`** writes only the `.paperless` file, never the note: the answer gives the embed to put there (`data.embed`). If the vault already has a `.paperless` file for that id, nothing is created and the answer names it. It does not ask the server, so `id=` and `title=` are taken as you give them (the search shows both).
- **`clear-cache`** removes only what the plugin itself cached: `<id>.pdf` and `<id>-original.pdf` directly in the cache folder of the settings that have their checksum `.json` file next to them, plus those files. Everything else stays (your own PDFs, also with such a name, other `.json` files, subfolders). The files go the way Obsidian is set to delete (system trash, `.trash` folder or permanently).
- **`sync-titles`** writes nothing from the command line. When you apply it in the app, the renaming also updates links in other notes (`data.linked_from` counts those notes) and keeps the previous names and contents in the plugin folder.

## How it works

A `.paperless` stub file (a small JSON file carrying the document ID) is a real file in your vault — it gets backlinks, appears in the graph, and works with autocomplete like any other file. An adapter on Obsidian's (undocumented) `embedRegistry` renders it: the document bytes are fetched from paperless-ngx using your API token, cached in the vault, and handed to Obsidian's own PDF viewer for display — no PDF renderer is bundled with this plugin. Architecture: [`AGENTS.md`](AGENTS.md).

## Contributing

Issues on [GitHub](https://github.com/johannes-kaindl/paperless-storage/issues); the canonical source is [git.jkaindl.de](https://git.jkaindl.de/jkaindl/paperless-storage). This project is test-driven (`npm test`, `npm run gate`); see [`AGENTS.md`](AGENTS.md) for the wider development workflow.

## Documentation

- [Documentation index](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.md)
- [Getting started](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.md#getting-started) — from installation to your first embedded document
- [Troubleshooting](https://github.com/johannes-kaindl/paperless-storage/blob/main/docs/README.md#troubleshooting) — messages, causes, fixes

## License

- **Code:** AGPL-3.0-or-later ([`LICENSE`](LICENSE)).
- **Docs/Text:** CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

Copyright © 2026 Johannes Kaindl.
