# Security Policy

## Supported Versions

Security updates are provided for the most recently released version of Paperless Storage. Older versions do not receive backported fixes; please update to the latest release.

## Reporting a Vulnerability

Please do **not** report security vulnerabilities through public issues. Report them privately by email to **code@jkaindl.de** (PGP-encrypted mail is welcome). You will receive a prompt acknowledgement and updates as the fix progresses.

## Data Handling / Scope

Paperless Storage holds an API token for your paperless-ngx server and keeps copies of documents from it in your vault; both can be confidential.

- **Requests go to the server address in the settings.** Showing an embed or opening a `.paperless` file asks the server for that document and downloads the PDF if it is missing or has changed, without a further click. The search window sends the words you type, while you type. There is no schedule.
- **Only “Move to paperless” changes something on the server.** It uploads the whole PDF with its name, after asking you. The plugin has no request that edits or deletes a document there.
- **The API token is kept in Obsidian's keychain, not in `data.json`.** If the keychain refuses a token that an earlier version kept in `data.json`, it stays there as plain text, and a notice and the settings page say so. A keychain entry from an earlier version is taken over and stays. Each device keeps the token for the server it was entered for.
- **The token goes over `https` or to your own computer.** Plain `http` to another computer needs the switch **Allow unencrypted on the home network**, which is off by default. The switch is stored in `data.json`, so it also applies on other devices that receive this file.
- **Redirects are handled differently on desktop and phone.** On the desktop a redirect from `https` to `http` is refused. On a redirect to another server the token is left out, and the PDF is never sent there: with status 307 or 308 the upload stops with an error. On the phone Obsidian's own request function follows redirects itself and can pass the token and an upload on to the other server; the plugin cannot prevent that there.
- **Documents lie in your vault as normal files.** By default, downloaded PDFs are cached in `_paperless-storage/` and this folder is hidden in the file explorer; a sync or backup of the vault can still include it. **Clear document cache** asks first and then deletes them the way Obsidian is set to delete files, so they can still be in the trash.
- **Earlier versions stay in the plugin folder as plain text.** Before the plugin overwrites a text note, changes links in a note or renames `.paperless` files, it saves the previous version under `snapshots/` there. Old versions are thinned out when a new one is written. **Move to paperless** puts the original PDF in the `.trash` folder of the vault once the stored copy has been compared with it; until you empty that folder, the file is still there.
- **Recognized text is written into a code block,** so links, embeds and HTML in it do not become active. Title, tags and names from the server become note properties, and the title becomes the file name after unsuitable characters are replaced. PDFs open in Obsidian's own PDF viewer.
- **Other plugins in the same vault can read the token from memory;** the plugin offers no API of its own. On the command line, `search` and `sync-titles` send requests and write nothing, `create-stub` creates a file without asking, and `clear-cache` needs the word `delete`. The answers contain neither the token nor the server address.
- **There is no telemetry.** Errors go to Obsidian's developer console and can name files in your vault; the token is removed from the server's error messages first.

If you have questions about the plugin's data handling beyond what is described here, the same private contact applies.
