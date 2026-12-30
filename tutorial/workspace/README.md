# Folio

Folio is a shared notebook, wiki and project tracker built with Plasma. Each page, including each database record, has a link you can open in another browser. The first visit shows a small design studio with a project board and a few pages to edit.

**Use disposable data on a trusted network.** The default starter lets anyone who can reach the server read and edit every page, including history, comments and images. Display names are labels. To require a login, configure a [private workspace](#private-workspace-on-the-native-server). Plasma is a developer alpha and Blood is pre-alpha. Blood’s ownership checker has known gaps and its cryptography and TLS are unaudited. Keep it out of production.

The native server shows the start of a page while the editor loads. Follow **Read full page** or open `/read` to browse without JavaScript. Use `/read/notes` for a direct link to the sample notes. Each opening is checked against the workspace index before editing starts.

## Start a new workspace

With the Plasma CLI from this checkout and Blood 0.0.26 on your path, run these commands from a directory for new projects. If you already have a generated project, start with the third command inside it.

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

This is a developer preview. Use disposable data. The native server has no hosted identity provider.

After eight failed access key checks for one member in a 60-second window, Folio refuses further checks until the window ends. This covers sign-in and confirmation of the current key. Saved recovery codes have a separate window. Successful sign-in clears the key counter. Successful key replacement clears both. Counters survive a restart, and retries during a pause do not extend it. Unknown names receive the same refusal and leave no counter behind.

These limits apply within one workspace database. For a group, an operator can also [share sign-in limits](#share-sign-in-limits). Someone who knows your ID could cause a temporary pause. Keep separate request limits at the network edge.

### Limit stored images per member

An administrator can open **Workspace access** in Settings, the reader's Pages list or at `/admin`. This read-only page shows local roles, allowances and stored bytes. Shared restrictions and suspensions still apply. Only the server operator changes the grant file.

Set the optional `media_bytes` field on a member in the private grant file. Use an integer from 0 to 134217728. For example, `"media_bytes": 8388608` allows 8 MiB. Omit it to keep just the workspace limit. Changing an allowance changes that member's grant, so they must sign in again.

Folio charges the original bytes once to the first account to upload each distinct image. Uploading an existing image reuses it at no additional cost. Set zero to refuse new images from that account. Reducing an allowance leaves previous images and revisions intact. A new image that would exceed either allowance receives HTTP 507.

Usage follows the account ID through role or key changes. Avoid reassigning IDs. Older images with no recorded owner count only towards the workspace total. The first start of this version adds an owner column to existing image stores. Back up the database before upgrading. Removing an image from a page does not reclaim its bytes.

### Inventory retained data

Set `FOLIO_DB` to an existing workspace using the current schema. From its generated project run `./bin/app inventory`. This local command opens the file read-only and prints one JSON document. It requires filesystem access to the database. Protect the output because it contains page, image and owner IDs. There is no public inventory route.

- `pages` and `revisions` count current pages and all retained versions, including the current ones. `trashed` lists pages marked as deleted. `hidden` lists other pages unreachable from the visible tree, including children of trashed pages.
- Each entry in `images` counts cover and image block occurrences in current and earlier versions separately. `owners` totals original bytes once per stored image. An empty owner means no recorded account.
- `unreferenced` lists stored IDs absent from every scanned version. An upload can still be waiting for its first save. Never treat this list as authorisation to delete files.
- `missing_count` counts references to absent pages and images, including parent links and inline page links. `missing_examples` gives up to 1,000 occurrences with the source page and revision. A hidden or trashed target still exists.
- `discussions` counts threads, resolved threads, replies and replies without an earlier root on each page with comments.

The scan holds one read transaction and decodes one retained page at a time. An invalid page, an inconsistent head or index, or an incomplete scan fails without printing a partial report. Run during a quiet period on a large workspace. An active reader can delay SQLite checkpointing. The command does not remove data or verify image contents.

### Save a recovery code

An operator can enable self-service key replacement in a private workspace with `FOLIO_SELF_RECOVERY=1`. Back up the database and stop older binaries first. Enabling the option signs everyone out and binds the database to this setting. Keep it set on subsequent starts and for local access commands.

1. While signed in, open **Account recovery** in Settings or the reader's Pages list. You can also visit `/recovery`. Confirm your current access key.
2. Store the code separately from your access key. It works once for up to 30 days. Creating another code replaces it. Anyone with your code and account ID can replace your key.
3. If you lose access, choose **Use a recovery code** on the sign-in page. Enter your account ID and code, then choose **Replace access key**.
4. Save the new key immediately. The server displays it once and signs out all your devices in this workspace. Sign in with the new key and save another recovery code.

The forms work without JavaScript, including for viewers. Recovery leaves permissions unchanged. An operator suspension prevents it. A group revocation invalidates existing codes. Other workspaces keep their own keys and sessions. Contact the operator if you lose the code, miss the new key or cannot sign in.

Folio stores fingerprints in the workspace database and leaves the owner-only file untouched. After a reset, the matching file key identifies the grant but no longer signs the member in. Changing the file key gives the operator control again. Follow the suspension procedure below for a compromised account. Treat backups of the database and grants as sensitive. Restoring earlier state can restore older credentials.

### Notify members about recovery

Folio can queue a notification when a member creates a recovery code, replaces a key or an operator completes recovery. Supply a private HTTPS receiver that maps the workspace and account ID to a **previously verified** contact. The receiver should tell the member what changed, when it happened and how to contact the operator if they did not request it. Keep credentials and recovery links out of the message.

1. Back up the database and stop older processes. Set `FOLIO_RECOVERY_NOTICES=1` alongside `FOLIO_SELF_RECOVERY=1` on the private server and for local account commands. First enrolment signs everyone out and binds the database to these settings.
2. In a separate scheduled process, set `FOLIO_DB`, `FOLIO_NOTICE_WORKSPACE` (the expected workspace name), `FOLIO_NOTICE_ORIGIN` (an HTTPS origin without a trailing slash) and `FOLIO_NOTICE_KEY` (a dedicated key generated with `openssl rand -hex 32`). For a private CA set `FOLIO_NOTICE_CA` to its trusted PEM file. Keep these delivery credentials off the web server.
3. Run `./bin/app access deliver-notices` from the generated project. Use one sender per workspace. Schedule it regularly and monitor failures. Enabling the queue alone sends nothing.

The sender posts JSON to `/folio/v1/recovery` with `Authorization: Bearer <key>`. Verify the key, deduplicate by `id` and return HTTP 204 only after accepting the event durably. The payload contains a random `id`, `workspace`, `account`, `created` (Unix seconds) and `event` (`code-created`, `key-replaced` or `operator-recovered`). The receiver chooses the delivery channel. Folio does not look up email addresses or send mail itself.

The event and account change commit together. A queue write failure rolls both back. Network delivery happens later, outside the transaction. Each run handles up to 32 events in insertion order and stops on the first failure, including a redirect. A lost acknowledgement can cause a repeat with the same ID. At 128 pending events for an account, Folio pauses new code creation for that account. The last valid code and operator recovery remain available. Protect the database and any backups as private data.

### Revoke sessions and recover an account

Run the following commands locally with the server's private settings, including an explicit `FOLIO_DB`. Start this version of the private server at least once to initialise the database. Stop older binaries before upgrading. The commands use the SQLite writer and do not start a listener. They apply to one database. Repeat in each affected workspace.

To sign Jo out on every device, run `./bin/app access revoke-sessions jo`. This leaves the key valid for a new sign-in. For a temporary removal, first exclude Jo from the shared role list, then revoke sessions while Jo is still listed in the local account file. Restore the role only after the command succeeds. This also retires sessions that made no requests during the removal.

For a lost or exposed key, take a different path.

1. While the original key is still in the account file, run `./bin/app access suspend jo`. Wait for success. The transaction signs Jo out everywhere in this workspace, blocks new sign-ins and saves a fingerprint of the retired key. Other accounts keep their sessions.
2. Verify Jo's identity independently. Generate a fresh random key as in the setup example. Replace only Jo's key in an owner-only copy of the file and rename the copy over the original. Keep keys out of command arguments, logs and source control.
3. Run `./bin/app access recover jo`. A missing account or retired key leaves the suspension in place. Give Jo the new key privately and have Jo sign in again. Both the local and shared role restrictions still apply.

The first suspension binds the database to recovery-aware servers. Restoring an old account file cannot reactivate a retired key. Restoring an old **database** can undo retirements and restore sessions. Reconcile access and rotate keys before serving a restored backup.

### Revoke access across databases

Private workspaces on one host can opt into the same SQLite register. Do this only when each account ID refers to the same person across those workspaces. Each workspace keeps its own grants, keys, sessions and data. The register contains a group identity, account IDs, random revision markers and suspension flags.

Stop the participating servers and back up the databases and companion files. Use a dedicated private directory outside every public tree on local storage. From one generated project initialise a new, empty owner-only file once.

```sh
export FOLIO_REVOCATIONS_DB="$HOME/.local/share/folio/group.sqlite"
mkdir -p -m 700 "$(dirname "$FOLIO_REVOCATIONS_DB")"
(umask 077 && set -C && : > "$FOLIO_REVOCATIONS_DB") && ./bin/app access init-shared
```

Set the same absolute path alongside each server's usual private settings. Enrolment signs out existing users and binds that database to the group. A missing or different register prevents a restart. During use the server checks the register on each protected operation and again around a private write. It refuses access if a check fails.

With that variable set, run one of these local commands. Use the exact account ID. The register cannot check the spelling against each workspace.

| Command | Effect in every participating database |
| --- | --- |
| `./bin/app access revoke-shared jo` | Invalidate Jo's sessions, including idle ones. Leave the existing suspension state unchanged. |
| `./bin/app access suspend-shared jo` | Invalidate sessions and block sign-in. |
| `./bin/app access resume-shared jo` | Lift the shared suspension. Require a new sign-in with a valid local key and current permissions. |

One commit changes the marker. Local session rows may remain on disk but fail their next check, even if the workspace was offline. An operation already past its final check can finish. A shared suspension does not rotate local keys. For a lost key, follow the local recovery steps in each affected workspace before resuming. Never roll the register back independently of the workspaces. An older backup can restore a previous marker.

### Check roles and revocations across hosts

Use a separate Folio process as a read-only authority. Keep its SQLite register on the authority host. Workspaces send the workspace name, account ID, a fresh request ID and the type of attempt, if any. Their local grants, access keys, recovery codes and cookies stay local. Each account ID must identify the same person throughout the group.

**On the authority host**

1. Initialise the [local register](#revoke-access-across-databases) once or use your existing register. Keep `FOLIO_REVOCATIONS_DB` set there.
2. Set `FOLIO_ROLES_FILE` to the [shared roles list](#coordinate-roles-across-workspaces). Include each participating workspace and its permitted members.
3. Set `FOLIO_AUTHORITY_KEYS` to a separate owner-only JSON file outside public directories. Use an array of objects with fields `workspace` and `key`. Generate a separate key for each workspace with `openssl rand -hex 32`. Deliver it privately to that workspace's operator.
4. Run `HOST=127.0.0.1 PORT=8056 ./bin/app access serve-shared`. Put a trusted HTTPS reverse proxy in front of this loopback listener. Forward only `POST /folio/v1/access` with its Authorization header. Disable caching and request logging of headers and bodies. Restrict network access to the participating hosts.

The authority checks the keys and roles files on each request. Replace them atomically. Run the existing `revoke-shared`, `suspend-shared` and `resume-shared` commands locally on the authority host. The service has no remote write endpoint. Revoke sessions explicitly when removing a role, including for members who may be offline.

**On each workspace host**

Stop older binaries and back up the database. Keep the normal private settings. Set `FOLIO_AUTHORITY` to the HTTPS origin, for example `https://access.example.org`, without a trailing slash. Set `FOLIO_AUTHORITY_KEY` to this workspace's service key. For a private certificate authority, set `FOLIO_AUTHORITY_CA` to its trusted PEM file. This replaces system roots for these calls only. Plain HTTP accepts only a literal `127.0.0.1` origin for isolated local tests or a trusted tunnel.

Leave `FOLIO_REVOCATIONS_DB` unset on clients. An existing local group can switch to the authority for the **same** register. Keep any existing local `FOLIO_ROLES_FILE` as an additional restriction. The least privileged of all applicable roles wins. First enrolment signs everyone out. A restart requires the same group and remote checks, including for local account commands.

A failed lookup, unexpected reply or changed group stops the operation. There is no cached permission fallback. A check can wait up to 1.5 seconds for HTTP while holding the workspace lock. Private edits check again after acquiring the writer and before commit. A revocation after the final check can still overlap that commit. Keep a local recovery plan for an unavailable authority. The development checks use separate servers behind a temporary TLS proxy on one machine.

### Share sign-in limits

An authority can limit checks across all participating workspaces on separate hosts. Keep the revocation register read-only for the service. Counters use a separate private SQLite file on the authority host.

1. Stop the authority and its clients. Use matching starter versions on all hosts. Back up the participating databases. On the authority host keep `FOLIO_REVOCATIONS_DB` set to the existing register.
2. Set `FOLIO_ATTEMPTS_DB` to a new empty owner-only file in a private directory outside public files. Run `./bin/app access init-limits` once. This binds the counter file to the group.
3. Keep both paths set on the authority host and start `./bin/app access serve-shared`. Use one authority process. Restart the workspace servers with their normal remote settings. They detect the limit on enrolment, sign everyone out and require it on later starts.

For each permitted account the group admits eight key checks in a 60-second window. Creating a code confirms the key and uses the same allowance as sign-in. Redeeming a saved code has a separate eight checks. A slot is taken before verification, including on success or an interrupted request. One workspace cannot reset another's counter. Blocked attempts do not extend the window. The local failed-attempt limit still applies.

An unavailable counter store stops new checks. Existing sessions still use the role and revocation checks. Keep the authority's clock accurate and protect the service keys. A workspace with a valid key can consume the shared allowance of its listed members. These limits complement the request limits at the network edge.

### Coordinate roles across workspaces

Two private Folio processes on the same host can read one operator-managed list of role limits. Each process still uses its own `FOLIO_ACCESS_FILE`, database, signing key and origin. Give each workspace a distinct name. For simultaneous browser sessions use separate hostnames or browser profiles because cookies on the same host are shared across ports.

**Try this with fresh databases first.** Enabling shared roles binds each database to that mode. Restarting without the file or using an older binary will fail. Back up an existing workspace before opting in. To keep an existing private workspace independent, leave `FOLIO_ROLES_FILE` unset.

For example, give Jo a separate local editor account in both `atlas` and `coast`. Use different access keys. Save the following JSON as an owner-only file outside both public directories. Set `FOLIO_ROLES_FILE` to its absolute path for both processes before starting them.

```json
[
  {"workspace": "atlas", "members": [{"id": "jo", "role": "editor"}]},
  {"workspace": "coast", "members": [{"id": "jo", "role": "viewer"}]}
]
```

Jo can edit Atlas and read Coast. An account must appear in both the local file and its workspace's list. The lower role wins, from `viewer` through `editor` to `admin`. A shared entry cannot create a local account. Omitted members cannot sign in. An empty `members` array suspends everyone in that workspace.

To make Jo a viewer in Atlas and remove access to Coast, replace the file atomically with this version, keeping owner-only permissions.

```json
[
  {"workspace": "atlas", "members": [{"id": "jo", "role": "viewer"}]},
  {"workspace": "coast", "members": []}
]
```

Each server checks both files on every protected request. A changed limit invalidates the affected session when the server observes it. Other members stay signed in. Private edits take the SQLite write lock, recheck the session and grants, and check the grants again before committing. A change after that last check can still overlap a commit. Use [session revocation](#revoke-sessions-and-recover-an-account) before restoring a previous grant. A server can miss a temporary removal between requests.

Keep the shared file within 64 KiB. Include each workspace once, with at most 128 distinct member IDs per workspace. Only IDs and roles belong in the member list. A malformed entry anywhere blocks all participating servers. A missing workspace blocks that server. Correct the file to resume service.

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
