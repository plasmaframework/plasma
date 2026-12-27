# Folio

Folio is a shared notebook, wiki and project tracker built with Plasma. Each page, including each database record, has a link you can open in another browser. The first visit shows a small design studio with a project board and a few pages to edit.

**Use disposable data on a trusted network.** The default starter lets anyone who can reach the server read and edit every page, including history, comments and images. Display names are labels. To require a login, configure a [private workspace](#private-workspace-on-the-native-server). Plasma is a developer alpha and Blood is pre-alpha. Blood’s ownership checker has known gaps and its cryptography and TLS are unaudited. Keep it out of production.

The native server shows the start of a page while the editor loads. Follow **Read full page** or open `/read` to browse without JavaScript. Use `/read/notes` for a direct link to the sample notes. Each opening is checked against the workspace index before editing starts.

## Start a new workspace

With the Plasma CLI from this checkout and Blood 0.0.24 on your path, run these commands from a directory for new projects. If you already have a generated project, start with the third command inside it.

```sh
plasma new folio --workspace
cd folio
blood pkg fetch
plasma dev
```

Open the address printed by the server. The default is `http://127.0.0.1:8055/`. Plasma embeds the starter in the CLI. The first build needs native build tools and a verified Blood package cache or access to the pinned dependencies. No JavaScript build step, hosted backend or API key is required.

Open `/tutorial` in a second tab or read `public/tutorial.html` offline. The eight lessons add a launch checklist and a progress report to this workspace.

For a standalone server, stop development and run the next commands from the project directory.

```sh
plasma test
plasma build
./bin/app
```

You can also run `blood test` and `blood run app.main` without installing Plasma. Keep `public/` and `data/` beside the project’s `bin/` directory. The binary serves the current files on disk. Use `HOST` and `PORT` to set the address.

### Prepare the editor files at startup

If you deploy a fixed set of client files, start the native app with `FOLIO_PRELOAD=1 ./bin/app`. Folio reads the registered scripts, styles, fonts, images and notices at startup and prepares their compressed representations where useful. This spends extra memory and startup time to avoid reading and compressing the same files on every visit. Restart the process after updating them. Leave this option unset for live changes to the files on disk.

Each source must fit 256 KiB. The complete set of plain and compressed bytes must fit 8 MiB. A missing or oversized file stops startup. The tutorial, workspace documents, uploads and generated draft module stay separate. The development server still reads from disk.

## Private workspace on the native server

You can require a member account before serving any page, image, search result, discussion, history or change. One deployment serves one workspace. The browser-local Studio demo uses its own data and has no server accounts.

After `plasma build`, use a fresh private directory outside the project. This example uses Python once to generate independent random keys. Run it from the project directory in a POSIX shell. The file creation fails if a grant file already exists.

```sh
umask 077
export FOLIO_ACCESS_FILE="$HOME/.config/folio-example/members.json"
export FOLIO_DB="$HOME/.config/folio-example/notes.sqlite"
export FOLIO_ORIGIN="http://127.0.0.1:8055"
export HOST=127.0.0.1 PORT=8055
export FOLIO_SESSION_KEY="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
python3 - <<'PY'
import json, os, pathlib, secrets
path = pathlib.Path(os.environ["FOLIO_ACCESS_FILE"])
path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
accounts = [("isla", "Isla", "admin"), ("jo", "Jo", "editor"), ("lee", "Lee", "viewer")]
members = [dict(id=user, name=name, role=role, key=secrets.token_hex(32))
           for user, name, role in accounts]
with path.open("x", encoding="utf-8") as file:
    json.dump(dict(workspace="atlas", members=members), file, indent=2)
PY
./bin/app
```

Open the configured origin. Look up a member’s `id` and `key` in the owner-only JSON file and use them to sign in. The example supplies account labels and generates a new key for each one. Keep keys out of source control, browser code and logs. Give members only their own credentials. Admins and editors can change pages and discussions. Viewers get a read-only document, including on deep links. Any signed-in member can use `/read` or `/read/home` without JavaScript. Only the server operator can change grants.

* Supply `FOLIO_ACCESS_FILE`, `FOLIO_ORIGIN` and `FOLIO_SESSION_KEY` together. Any partial configuration stops startup. Set `FOLIO_PRIVATE=1` to require configuration even with a new database. A database opened in private mode is bound to its workspace and refuses to reopen anonymously.
* For HTTP, use a loopback origin and listener with a matching port. For HTTPS, set the exact public origin without a trailing slash and preserve the public Host at a trusted TLS proxy. Keep the native listener private. Forwarding headers cannot override the configured origin.
* The file supports 1 to 128 accounts in at most 64 KiB. Use distinct IDs and display names. IDs and workspace names accept 1 to 64 ASCII letters, digits, underscores or hyphens. Each access key needs 64 lower-case hex digits from a secure random source. Use a regular file with owner-only permissions. Keep this file, SQLite database, backups and all SQLite companion files outside `public/`.
* Replace the file atomically to revoke or update a grant. The next request checks the current membership, role and key. A changed account must sign in again. Each edit and comment uses the server’s display name. Missing or invalid grant data blocks access.
* Sessions last one hour by default. Set `FOLIO_SESSION_TTL` in seconds. Keep the signing key stable across restarts in a private secret store to retain sessions. The example key lasts for the current shell. During planned rotation, set `FOLIO_PREVIOUS_SESSION_KEY` to the earlier signing key temporarily.
* Private editors poll for authorised changes every five seconds while visible. The server disables long-lived event subscriptions in this mode. Drafts and preferences stay in memory. Wait for **Saved** before leaving or reloading. Sign out from the sidebar or **Settings**.

This is a developer preview. Use disposable data. The native server has no password recovery, sign-in throttling or hosted identity provider.

## Take a tour

1. In **Settings**, choose a display name. Open **Studio home** and click **Board** above Projects. Move Harbour identity to In review, then click its title. The record opens as a page with its own notes.
2. Under **Project notes**, type `/` on a fresh line to add a task, quotation, image or linked database. Try `@` followed by a page title. Select a phrase to add a link, style it or start a comment.
3. To rearrange a block, drag its grip. The grip menu also offers Move up, Move down, Duplicate, Turn into and Colour. Press Tab to indent under a toggle. Fold the toggle to hide the indented section.
4. Choose **Templates** and start a creative brief or a reading list. Open the page menu to change its width or typeface, move or duplicate the page, export Markdown or review previous versions. Moving a page to Trash hides its descendants until you restore it.
5. Open the same page in a second window and edit a different block. Folio follows saved changes and combines compatible edits. If two edits overlap, compare both versions and keep one or save a separate copy. Select **Version history** to restore an earlier page as a new version.
6. Choose **Share** to copy a link. On another device the link needs a server address that device can reach. A loopback address works only on the server’s own machine.

In a text property, press Shift Enter to add a line and Enter to save. Leaving the value unchanged keeps its original line endings. Editing a multiline value uses the browser’s line feeds. If another editor removes the block you selected, click where you want to continue before typing.

Use ⌘ on macOS or Ctrl on other platforms.

| Keys | Action |
| --- | --- |
| ⌘ K | Find a page or link selected text |
| ⌘ S | Save now |
| ⌘ Enter | Complete a task, fold a toggle or exit a code block |
| ⌘ Shift M | Start a comment |
| ⌘ D | Duplicate the current block |
| Shift Enter | Insert a line break |
| ⌘ Z or ⌘ Shift Z | Undo or redo an editor change |

### Keyboard and touch

Open **Sort** and type `o` to reach Owner. In **Filter**, the arrow keys keep working in the text field. When editing a status, use the arrows and Enter to save, or Escape to cancel. In search, press Up from a blank field to reach the last page. A single Escape closes the picker even when it contains a phrase.

F6 moves focus to a notification and back. A notification inside an open dialog stays in that dialog. Use the buttons directly on touch screens. The framework serves `/menus.js`, `/choices.js` and `/notices.js` from the runtime. Keep their routes when adapting the editor.

## Data and limits

The server uses `folio.sqlite` in the current directory by default. Set `FOLIO_DB` to choose another file. Keep it outside `public/`. A new file receives the sample pages once. To start without sample pages, choose a new name.

```sh
FOLIO_DB=blank.sqlite FOLIO_EMPTY=1 ./bin/app
```

Folio enables SQLite write-ahead logging (WAL) with full synchronisation after initialisation. Use a private directory on a local drive. For a backup, stop the server cleanly and keep the database together with any `-wal` and `-shm` companions. Copying just the main file while the app is running can omit saved edits. Use one server process per workspace. The live notification channel is in memory. Page revisions and the search index are persisted together in SQLite.

Page edits, imports, comments and uploads check the connection before and after acquiring the SQLite writer and just before committing. An observed disconnect at any of these points rolls the change back. A lock wait already in progress can still take up to the configured busy timeout. The server may learn of a disconnect after a write has committed. If a save loses its reply, read the current version before retrying.

- Each workspace holds up to 750 pages including the trash. Each page has up to 2,000 blocks and 16,000 text runs. A normal save includes the revision and page in a JSON request of up to 1 MiB. The server retains the latest 30 versions of each page.
- A database defines up to 16 properties and each record has its own history. Deleted properties, comments and linked records are outside the scope of restoring a page’s text. A duplicated branch gets new page IDs and links between its copies. Existing discussions and versions stay with the original pages.
- A page can have up to 250 comments including replies and resolved discussions. Comments allow one reply level. Attach a comment to a passage to keep its quote even after the words change.
- Upload still PNG, JPEG and WebP files up to 4 MiB, 8,192 pixels per side and 24 megapixels. The browser decodes the image. The server checks the file structure and keeps its original bytes for old revisions. Duplicate uploads reuse storage. The workspace limit is 1,024 distinct files or 128 MiB.
- **Import** accepts UTF-8 Markdown, plain text or CSV up to 500 KiB. CSV uses the first column for names and supports 200 records and 16 properties. Importing a collection or duplicating a branch saves at most 201 pages together within 2 MiB. Failed batches leave no partial rows.
- Markdown preserves ordinary formatting and page links. Images reference this workspace, remote images become captions and styles such as highlights and folded state are lost. CSV exports matching rows in view order. Text that looks like a spreadsheet formula gets a leading apostrophe, which remains on reimport. These exports are for transfer. Use SQLite for a complete backup.
- In the default open workspace, the display name, theme, favourites, view settings and unsent draft copies live in the current browser. Local drafts are unencrypted. Review them in **Settings → Recover local drafts**. Avoid confidential material and shared devices. Keep the page open until it shows **Saved**.

## Where to make changes

In the generated project, start at `app/main.blood` for routes, `app/model.blood` for data and `app/store.blood` for page transactions and search. The source templates in the framework checkout have an additional `.in` suffix. `public/app.js` connects the editor to Plasma’s autosave module and events. `public/blocks.js` defines the rich text schema, `public/editor.js` handles editing and `public/tables.js` renders table and board views.

The generated project includes the Plasma licence under `licenses/`. Keep the [browser component licences](public/third-party.txt) with redistributions. The illustrations and example studio are part of this starter.
