# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (without a `v` prefix).

## [Unreleased]

## [0.13.1] — 2027-01-01

### Changed

- The record of saved API tokens on each device is now kept up to date per entry. In some cases you are asked to enter one again.

## [0.13.0] — 2026-12-30

**Update all devices that share a vault.** A device with an earlier version handles the token the old way.

### Changed

- Each device keeps the API token for the server it was entered for. If another device changes the server, a notice asks for the token that belongs to it. A token that is stored already keeps working after the update.
- An upload does not follow a redirect to another server; it stops, and the message says that the server is unreachable. Enter the final address of your server, one that does not redirect.
- If the keychain does not take the token and it stays in `data.json` as plain text, a notice and the settings page say so.

### Fixed

- **Move to paperless** keeps the original if the new link is not saved in every note, and the message names the notes.
- The link to a document is saved right after it is inserted. If that fails, a message names the note and the document.
- A change to a note that is being edited in a Canvas card, in the page preview, in a table cell or in a second window stays, and typed text stays with it.
- Title, correspondent, type, tags and text of a document stay plain text in the text note. In the properties a value can carry an invisible character (U+2060).
- The token is found again when the settings file does not name where it is stored.
- A token that is only in plain text in `data.json` stays when a settings file without it arrives from another device.
- An old connection test result disappears while you type a new token.
- In the list of earlier versions, the text of a button sits in its middle.
- A damaged or half-synced `data.json`: the notice says what starting over with default settings costs, and several rare cases in which a setting could be lost are closed.

## [0.12.3] — 2026-12-25

### Changed

- If `data.json` is there but cannot be read (damaged or half synced), the plugin does not start. Until now it started with default settings. The file stays as it is. A notice names it and offers “Start over with default settings”, which keeps the damaged file under another name. As soon as a readable version arrives, for example from Obsidian Sync, the plugin starts by itself.

### Fixed

- If Obsidian saves an open note at the moment the plugin writes into it, for example because you switch to another note, the changed links after moving a file to paperless and the text of a document note are no longer lost. Until now they could be missing from the note although they had been reported as done.
- A note that is not stored as UTF-8 text, for example in Latin-1, is no longer changed, and the message says why. Until now changing the links or the text of a document note replaced its umlauts and other special characters for good.
- Inserting a document beside a numbered list no longer changes the numbers of your own lines. Until now `24. December` could become `6. December`.
- A change that shortens the properties of an open note, or that concerns the property your cursor is in, now reaches the note.
- The text of a document that you fetch as a note stays plain text there. A note fetched earlier that you have not changed is brought up to date without a question the next time you fetch its text.
- Hiding the folder in the file explorer now also works in pop-out windows.
- A folder that is not text in `data.json`, for example `null` after an edit by hand, no longer keeps the plugin from starting.
- If a settings change cannot be saved, for example on a full disk, a notice says so. Until now it was lost without a message when Obsidian closed.
- Command line: a control character in an answer can no longer clear the terminal or cover earlier lines.

## [0.12.2] — 2026-12-25

### Fixed

- **Insert document** puts the link only into the note that was open when you ran the command. If that tab shows another note or reading view by the time the document's file exists, nothing is inserted and a notice names the file. Before, the link could land in the other note, replace text selected there or go missing without a notice, and a note could lose text.
- Selected text now stays, and the link follows it. The link no longer goes into the properties or a code block.

## [0.12.1] — 2026-12-25

### Fixed

- **Get text as note** names a note of the document that it cannot read or that is not UTF-8 text, and writes nothing. Before, it only said that the note could not be written, or it created a second note next to it.
- Renaming a note to the name of a deleted file no longer costs it its earlier versions. **Versions of this file** marks the versions of the deleted file as “probably an earlier file of this name”.
- If `data.json` is there but cannot be read when Obsidian starts (damaged or half synced), the plugin no longer overwrites it with default settings on its own.
- If a synced settings file arrives while the plugin is saving a change you just made, that change is no longer lost.

### Security

- Clearing the **API token** field also removes a copy of the token in `data.json` when the keychain refuses to delete its entry.
- When the plugin starts without saved settings (a new vault, or installed again), it no longer picks up an API token left in the keychain, so enter the token once. On a phone, where all vaults share the keychain, it could have been the token of another vault.

### Documentation

- `SECURITY.md`: how to report a vulnerability, what the plugin sends, where the token, cached PDFs and earlier versions are kept, and where the protection ends.
- README: the switch for unencrypted `http` is stored with the plugin settings, not per device.

## [0.12.0] — 2026-12-24

### Added

- New command “Move to paperless” (PDF file menu and command palette): uploads the PDF, compares the stored original byte for byte, changes links and embeds to a `.paperless` file and only then moves the PDF to the vault’s `.trash` folder; needs the rights add_document and view_paperlesstask.

## [0.11.0] — 2026-12-23

### Added

- “Get text as note” fetches the recognized text, tags, correspondent, type and date of one paperless document into a note; an edited note is only overwritten after you confirm.
- “Versions of this file” restores a note as it was before the plugin overwrote it.

## [0.10.5] — 2026-12-23

### Fixed

- Clearing the cache now deletes only the files the plugin made itself, and a foreign file at a cache path is kept under a new name.

### Changed

- The API token is stored per vault.

## [0.10.4] — 2026-12-23

### Changed

- Requires Obsidian 1.16.2 or later.

### Fixed

- Docs: cached copies of displayed documents are stored in the vault, desktop requests with your token use Node's https/http instead of requestUrl, and changed documents are fetched again automatically.

## [0.10.3] — 2026-12-22

### Changed

- README: settings screenshot updated to the current settings page.

## [0.10.2] — 2026-12-22

### Fixed

- **Insert document** is available when the plugin’s own view in a sidebar has focus.
- The CLI status counts only cached documents, and the help and README no longer say that clearing the cache removes your own PDFs.

### Changed

- The plugin is built with obsidian-kit 0.160.1 and code-kit 0.131.0.

## [0.10.1] — 2026-12-17

### Fixed

- Clear document cache now removes only `<id>.pdf` and `<id>-original.pdf` files directly in the cache folder.
- A rejected API token is shown as such in embeds instead of "server unreachable".

## [0.10.0] — 2026-12-15

### Security

- The API token goes over unencrypted `http` only to this computer or with **Allow unencrypted on the home network** (off by default).

  **If your paperless server is reached over `http` in your home network, you have to turn the switch on** (Settings → Paperless Storage → Connection), on every device. Until then search, title synchronization, the connection test and loading a document that is not cached are refused; a document that is already cached is still shown, with a notice. `https` addresses are not affected.

### Changed

- The plugin is built with obsidian-kit 0.157.0 and code-kit 0.127.1.

## [0.9.2] — 2026-12-15

### Security

- If a server or proxy repeats your API token in an error response, the token is now removed before the message is shown in **Test connection** or returned by the CLI commands.
- A response that cannot be read is no longer quoted in the error message, and an API token with characters that cannot stand in a request header is refused without being quoted.

### Changed

- Spaces and line breaks around the API token are ignored.
- The plugin is built with obsidian-kit 0.155.0 and code-kit 0.126.0.

### Fixed

- **Clear document cache** leaves other `.json` files in the cache folder where they are; only the checksum files of cached PDFs go with them. **Warning:** it still moves every `.pdf` below the cache folder to the trash, at any depth and including PDFs of your own, so do not keep other files there.
- A checksum file is no longer written over another `.json` file of the same name.
- With the cache folder set to `/`, documents are now cached in the default folder `_paperless-storage` instead of the vault root. PDFs already cached in the root stay there.

## [0.9.1] — 2026-12-11

### Added

- The help row in the settings has a **Request a feature** button that opens a new GitHub issue.

### Changed

- The plugin is built with obsidian-kit 0.149.0 and code-kit 0.123.0.

### Fixed

- The help text at the API token field now says where to find the token in paperless-ngx.

## [0.9.0] — 2026-12-08

### Changed

- **The settings are grouped as Documents, Storage and Connection.** The switch for the cache folder is now called "Hide cache folder in the file explorer", and the cache folder field suggests folders as before. Your settings and the stored API token carry over unchanged.
- **The API token field has a button to show the value, and saves when you leave the field** instead of on every keystroke. If the keychain does not accept a new value, the field says so and keeps your input; it is not written to the settings file.
- **"Test connection" shows its result below the row** instead of in a notice.
- The plugin is built with obsidian-kit 0.137.0 and code-kit 0.115.0.

## [0.8.0] — 2026-12-06

### Added

- **Commands for the Obsidian CLI** (Obsidian 1.12.2 and later, desktop): `paperless-storage:status`, `search` (id and title of documents on your server, read only), `sync-titles` (preview only: the renaming stays in the app), `create-stub` (the `.paperless` file for a document next to a note, with `dry-run`) and `clear-cache` (needs the switch `delete`, with `dry-run`). No answer carries the API token or the server address.

### Changed

- The plugin is built with obsidian-kit 0.131.0 and code-kit 0.109.0.

## [0.7.0] — 2026-12-04

### Changed

- **"Synchronize document titles" keeps the previous names and contents in a snapshot folder per run,** `<config folder>/plugins/paperless-storage/snapshots/by-run/<timestamp>/` (one copy of each file under `files/` plus a `manifest.json`), instead of a single `title-sync-backup-….json` in the plugin folder. Old runs are thinned out over time; backup files written by earlier versions stay where they are.
- Messages inside a document embed (loading, offline, errors) now use the shared status indicator: icon, colour and text.
- Internal: the plugin's code now lives in the shared kit (`obsidian-kit`, `src/apps/paperless-storage/`) and is vendored from there; this repository keeps the entry point, the manifest and the style sheet.

## [0.6.1] — 2026-12-02

### Fixed

- **Clear document cache only removes files in the cache folder spelled exactly as in the settings.** Since 0.6.0 a folder that differed only in upper or lower case (`Paperless` for `paperless`) was cleared too, including your own PDFs and JSON files in it. If the configured folder does not exist, nothing is removed now and a notice names the folder with the other spelling. While only that other folder exists, downloads are still cached and read there. If both spellings exist (possible on case-sensitive file systems), only the configured one is read and written.

## [0.6.0] — 2026-12-02

### Changed

- **Paperless Storage now needs Obsidian 1.15.1 or newer** (before: 1.8.7). The settings page is drawn by Obsidian itself from the plugin's definitions, and the API token always goes to Obsidian's keychain; the notice for versions without a keychain is gone.
- Kit pins move to obsidian-kit 0.116.0 and code-kit 0.97.0 (before: 0.102.0 and 0.82.0); the store scanner `eslint-plugin-obsidianmd` moves to 0.6.0. Opening the settings from an embed, reading the display language, creating the cache folder, the help row in the settings, a free stub name (` 2`, ` 3`, …) and the check of the API reply now come from the shared kit.

### Fixed

- **A server that accepts the connection and never answers no longer leaves an embed at "Loading document…" for good.** Metadata and search requests are given up after 30 seconds, a document download after 5 minutes; the embed then shows the cached copy or the matching message with **Retry**.
- A cache folder that exists in a different spelling than in the settings (`Paperless` for `paperless`) is now used: documents are written there, found again for offline reading, and removed by **Clear document cache**.

## [0.5.0] — 2026-11-11

### Changed

- **New and renamed stub files follow the shared file-name rules.** A colon followed by a space becomes " — ", `*` becomes `_`, `"` becomes `'`, `? < >` are dropped, `\ / | :` become `-`, and `# ^ [ ]` no longer stay in the name (they broke the embed link `![[…]]` that the insert command writes). If the "Filename Sanitizer" plugin is installed, its settings decide instead. Names are still capped at 100 characters. Existing stub files are not renamed; only a new stub, or a rename after a title change, gets the new name.

## [0.4.2] — 2026-10-18

### Changed

- Internal housekeeping: the shared kit libraries were updated (obsidian-kit 0.63.0, code-kit 0.31.0). The changes in between (a copy button on the thinking block, a text-area suggester, Claude as a language-model provider, LM Studio detection from model metadata, kit texts for image, OCR and audio errors) touch no part this plugin shows; what changes visibly for you is listed separately.
- **“Clear cache” finds the cache folder however it is written in the settings.** A trailing or leading slash, `./`, spaces around the name and an umlaut typed in decomposed form no longer make it miss the folder; a folder that merely starts with the same letters (`cache-old` next to `cache`) is still left alone, and an empty folder name still clears nothing.

## [0.4.1] — 2026-10-16

### Changed

- The README shows current screenshots: the settings with the keychain note and the "Test connection" row, and a document embedded from paperless.
- Internal change, nothing changes for you: the keychain access for the API token now comes from the shared kit library instead of a local copy of it.
- Internal housekeeping only, nothing changes for you: the shared kit libraries were updated (obsidian-kit 0.61.0, code-kit 0.28.0). The changes in between (a language-model change for Gemma 4, a new Claude provider, endpoint-manager notifications, a Kit test mock) touch no part this plugin uses in a visible way.

## [0.4.0] — 2026-10-14

### Added

- **New button *Test connection* in the settings** checks the server URL and the API token with one search request and says what is wrong (a rejected token gets its own message).
- **The loading and error states of an embed now show a status icon and an explicit state** (a spinner while loading, a warning when only the cached copy could be shown, an error otherwise) and are announced to screen readers. An embed that failed offers **Retry**; a missing or rejected token offers **Open settings**, and so does the "not set up yet" message.

### Changed

- **Synchronize document titles now asks first.** It shows which titles change (old → new), and saves the previous names and contents to a backup file in the plugin folder (`title-sync-backup-<time>.json`) before renaming anything; if the backup cannot be written, nothing is renamed. There is no automatic restore yet: the backup is for restoring by hand.
- **Clear document cache now asks for confirmation.**
- **Command names, the settings page and the notices are now translated** (German added); before, only some messages were.
- Kit vendoring raised from `obsidian-kit` 0.37.1 to 0.60.1 and from `code-kit` 0.5.0 to 0.27.1. Nothing changes for users: the Kit's folder-hiding module now also accepts a list of folders, which this plugin does not use (it still passes the single cache folder, so the generated rule is the same). The gate and tests ran green before (70) and after (72; the two new tests cover the cache-folder rule following a changed setting).

- **The API token now lives in Obsidian's keychain instead of in plain text in `data.json`.** The vault sync and every backup carried `data.json` along, and with it the token. An existing token is moved into the keychain on the first start after the update and removed from `data.json`. The keychain is per device: if you sync the vault to a second device, enter the token there once. If the keychain rejects the value, or your Obsidian is older than 1.11.4 and has none (the plugin still supports 1.8.7), the token stays in `data.json` as before; a notice tells you in the second case.

### Fixed

- **A document that was replaced or reprocessed in paperless is now fetched again.** The cache never refreshed: the plugin compared the server's checksum with one stored in the `.paperless` file, and nothing ever wrote it, so a cached document stayed as it was until you ran *Clear document cache*. The plugin now keeps the checksum in a small `<id>.json` file next to the cached PDF (the `.paperless` file you sync and link stays untouched) and compares it on every display. A cached PDF from before this change has no checksum yet: it is downloaded once more the next time the server is reachable, and after that follows the server. *Clear document cache* now also removes these checksum files.


## [0.3.2] — 2026-10-03

### Added

- The GitHub release now also carries a ready-to-unpack `paperless-storage.zip` (the plugin folder with `main.js`, `manifest.json` and `styles.css`) and a `checksums.sha256` file. For a manual install, download the zip and unpack it into `.obsidian/plugins/` instead of creating the folder and saving three files by hand.

### Changed

- Internal design notes moved out of the repository; the user documentation is unchanged.

## [0.3.1] — 2026-09-26

### Changed
- **The cache folder is now hidden together with its contents.** Hiding uses the Kit's `folder-hide` module (`obsidian-kit` 0.43.0) instead of a local copy. The old rule only hid the folder row; if the folder was expanded in the file explorer, its cache files stayed visible. The stylesheet is attached to the main window's document (`rootSplit.doc`) and created in that window's own realm, so a pop-out window or the separate settings window can no longer receive it by mistake. It is installed once the workspace layout is ready.

## [0.3.0] — 2026-09-26

### Added

- Help row at the top of the settings with links to the documentation and the issue tracker.

## [0.2.3] — 2026-09-26

### Added

- User documentation: a documentation index with Getting started and Troubleshooting (English and German), linked from the README.
- README screenshots: hero, the Insert document search window, the offline notice and the settings tab, recorded against a demo server with invented documents (`npm run shots`).

### Fixed

- README: removed the claim that the plugin re-fetches a document when it changes on the server (a cached document is only refreshed by clearing the cache), and corrected the German README, which said desktop only although the plugin runs on mobile too.

## [0.2.2] — 2026-09-24

### Changed

- `authorUrl` in the manifest points at the GitHub profile again, now that the plugin returns to the Community Store.

## [0.2.1] — 2026-09-03

### Fixed

- `authorUrl` in the manifest pointed at a GitHub profile that is not publicly reachable (the account is flagged; anonymous requests get a 404). It now points at the Forgejo profile the code actually lives on. `authorUrl` is an availability promise — one that cannot be kept is worse than a plain one.

## [0.2.0] — 2026-09-02

### Changed

- **The plugin now runs on mobile** (`isDesktopOnly: false`). Nothing in the code had to change — it never used a Node or Electron API: it fetches over Obsidian's `requestUrl`, caches through the vault API, and renders in Obsidian's built-in PDF viewer. The flag had been set defensively in August, when no test device was available, and stayed unmeasured until now. Verified on a real device: the document renders inline, and the token-authenticated fetch works there too. The three lines of evidence that preceded the device test are in `2026-09-02-mobile-spike-ergebnis.md` (maintainer's vault cockpit), along with what each of them could *not* show.

## [0.1.2] — 2026-08-06

### Fixed

- Settings tab now implements the declarative settings API, so its settings appear in Obsidian's built-in settings search on 1.13.0+.
- Clearing the document cache now respects your file-deletion preference (moves cached files to trash) instead of deleting them permanently.

## [0.1.1] — 2026-08-06

### Fixed

- Moved the vendored test-only Obsidian mock out of `src/` (Community Store review scans every `.ts` file under `src/` regardless of local lint ignores, and flagged the permissive mock's `any` types as dozens of warnings — a "Caution" rating despite a clean local lint).

## [0.1.0] — 2026-08-06

### Added

- Embed documents from a paperless-ngx instance directly in notes (`![[Document.paperless]]`), rendered by Obsidian's own PDF viewer — no bundled renderer, no public share links.
- Search modal to insert a document into a note (`Insert document` command).
- `.paperless` files open in a full-pane view when clicked in the file explorer.
- Command to synchronize stub titles with the current document title on the server.
- Command to clear the local document cache.
- Settings: server URL, API token, cache folder (with autocomplete and optional hiding in the file explorer), archive vs. original file version, default embed height.
