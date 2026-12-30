# Build a workspace with Plasma

[Folio](tutorial/workspace/README.md) is a local workspace for notes, linked pages and databases. Open the sample studio in two windows to try collaboration. This guide follows one edit from a browser to SQLite and back.

[Build the CLI from this checkout](README.md#get-started) with Blood 0.0.28. The [alpha.6 CLI and project ZIP](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6) use the same toolchain. The [Blood Web tutorial](https://plasmaweb.dev/blood-web/) adds an optional Status view to a fresh starter. To add your own template and a progress report, follow the [eight-lesson tutorial](tutorial/folio.md). You can also [try Folio](https://plasmaweb.dev/studio/) with a sample that stays in this browser. Blood and Plasma are experimental. The default server lets anyone who can reach it read and edit the workspace. Keep it on a trusted network with disposable data.

## 1. Create the app

```sh
plasma new folio --workspace
cd folio
blood pkg fetch
plasma dev
```

Open the printed URL. In **Studio home**, click **Board**, move a project to a different column and open its title. You’re editing a page. Its status, owner and due date also appear in the linked view on the home page.

The first launch reads [the seed data](tutorial/workspace/data/seed.json) in parent-first order. Initialisation writes the full set in one transaction. File-backed workspaces then switch to SQLite write-ahead logging with full synchronisation. Use a local drive and stop the server before backing up the file and any `-wal` and `-shm` companions. For a blank workspace, start the server with `FOLIO_EMPTY=1` and a fresh `FOLIO_DB` path. Keep this database outside the public directory.

When you open `/` or `/p/:id` in a browser, the native server can send the title, cover and opening paragraph in the first HTML response. Follow **Read full page** to read without JavaScript. The editor still fetches the workspace index. It can skip a separate page request when the embedded document and the index agree on the workspace, page and revision. Pages over 64 KiB, hidden pages and missing documents have no embedded copy. A changed page loads from the API.

This response is for requests that explicitly accept `text/html`. It uses `Cache-Control: no-store` and varies on `Accept`. In an open workspace a request with only `*/*` still receives the static shell. Studio keeps using its own local data.

For a read-only copy, open `/read` or follow a page at `/read/home`. The [native reader](tutorial/workspace/app/viewer.blood.in) renders the document, linked records and navigation without JavaScript. A missing page or a child of a trashed page returns 404. The read-only URL leaves the editor available to anyone who already has permission.

To restrict access, follow [Private workspace on the native server](tutorial/workspace/README.md#private-workspace-on-the-native-server). Use a separate SQLite file and access file for each workspace. Viewers always receive a read-only document. Editors and admins can save and comment. Private tabs check for changes every five seconds while visible and keep drafts in memory. Wait for **Saved** before leaving. The examples below use the default open workspace.

The local starter also supports [shared role limits](tutorial/workspace/README.md#coordinate-roles-across-workspaces). One operator can restrict accounts across several private processes without sharing account keys. Each database that opts in requires a roles file on subsequent starts.

The operator can [revoke sessions, suspend one account or recover it with a fresh key](tutorial/workspace/README.md#revoke-sessions-and-recover-an-account) locally. Suspension and recovery survive a restart. A change to a shared roles file alone can go unnoticed between requests.

For several local databases, [join a revocation group](tutorial/workspace/README.md#revoke-access-across-databases). One operator command can invalidate every participating session for an account, including those on a stopped server. For workspaces on separate hosts, use the [read-only authority](tutorial/workspace/README.md#check-roles-and-revocations-across-hosts).

With [self-service recovery](tutorial/workspace/README.md#save-a-recovery-code) enabled, a signed-in member can save a single-use recovery code in advance. The [recovery checks](tests/workspace_recovery.py) exercise the no-script forms, concurrent redemption, expiry, rollback, suspension and restart. Optional [recovery notifications](tutorial/workspace/README.md#notify-members-about-recovery) use a transactional queue and a separate HTTPS sender.

The [workspace access page](tutorial/workspace/README.md#limit-stored-images-per-member) reports local grants and persistent image usage to administrators. The [quota check](tests/workspace_quota.py) races two native processes for the last bytes in a member's allowance. This checks SQLite accounting only. Use one server per workspace for live notifications.

The [private workspace checks](tests/workspace_access.py) use two accounts in separate browser profiles. The admin changes a status in a phone-sized window. The editor sees the change, begins an Owner edit and loses edit access. After signing in again, the new viewer sees the saved status and the original owner. An unsaved draft disappears when access changes.

### Retaining images, comments and deleted pages

Folio keeps stored images when a page changes. The [read-only inventory](tutorial/workspace/README.md#inventory-retained-data) scans current and retained revisions, including trashed pages and descendants. The [inventory test](tests/workspace_inventory.py) checks an uncommitted write, a corrupt earlier revision, owner totals, missing targets and threads. An upload can precede its first page save.

A future purge needs an explicit retention policy for unused uploads, trash and discussion threads. Preserve a restorable backup. Recheck the references and retention cut-off inside the write transaction, keep parent comments with replies, and skip anything changed since the inventory. Verify restored history and exact media bytes before and after an interrupted purge. No purge runs today.

## 2. Add content

Choose **New page**, enter a title and press Enter. Type `/` for the block menu. Choose a heading, then add a task by typing `[]` followed by a space. Enter `@` and choose an existing page. The target now lists a backlink.

The editor has three boundaries.

- [blocks.js](tutorial/workspace/public/blocks.js) translates between ProseMirror nodes and the application’s blocks. Each block has a durable ID, type, indentation and formatted text runs. Splitting a block creates another ID.
- [editor.js](tutorial/workspace/public/editor.js) manages editing, selection and commands. Database views, file uploads and page references live in non-editable objects inside the editor. They have their own controls.
- [model.blood.in](tutorial/workspace/app/model.blood.in) defines the wire types and validates incoming data. The browser renders plain text and selected marks. The stored value contains no executable HTML.

In the generated project, `.blood.in` source templates become ordinary `.blood` files under `app/`.

### Shared controls

The default linked table shows record names from the workspace index while it loads the properties. You can follow a name immediately. Editing waits for the property definitions. If the connection drops, choose **Retry**. A saved sort, filter or board waits for the definitions before showing any records. If a collaborator trashes the database during loading, even a successful late reply leaves **Page unavailable** in place.

Open **Studio home** and focus **Sort**. Press ArrowDown to start at the first command or ArrowUp to start at the last. Type `o` to focus Owner. Enter applies the sort and Escape cancels. Both return focus to Sort. Tab moves to Database options and Shift+Tab returns to Sort. **Filter** opens a form where the text field keeps its normal editing keys.

Focus a status and press either arrow to open the [select](CHOICES.md) at the current value. Move to another value and press Enter. Focus follows the same record and property when the table redraws, even if the sort order changes. Reload to check the saved value. Folio mounts each panel on demand. The trigger announces its popup type and expanded state between uses, and points to the panel with `aria-controls` while open.

Open a cell such as **Owner** and type a new value. Resize the window or scroll the table. The form keeps your text and selection. Press Escape to discard the edit and return to the cell, or Enter to save. Clicking outside the form also dismisses it without saving.

Try a second window on the same workspace. Changing a record there closes a stale Sort or Status popup in the first window. If you are typing in a cell form, Folio holds the table update until you finish. A concurrent change to that record causes a stale save to fail and leaves the text available to copy. Press Escape to see the latest record, then reopen it to edit. If a collaborator removes the entire linked database, its open panel closes with it.

Press Command+K on macOS or Ctrl+K elsewhere. Up from the empty search field chooses the last page. Type `Harbour` and choose the second title before the full-text results arrive. Search keeps the same page highlighted if it is still present. **Page options → Move to** requires a valid page or the workspace root. An unmatched phrase cannot move the page.

These paths use [menus and popovers](MENUS.md), [autocomplete and combobox](CHOICES.md), and [tooltips and toasts](TOASTS.md). F6 moves to a notification and back. Its actions also stay accessible by touch. The native server serves these modules through the [workspace routes](tutorial/workspace/app/main.blood.in). The browser-only Studio includes the same source files. The [Folio checks](tests/workspace_controls.py) exercise them together.

## 3. Save a version

Change a paragraph and inspect the POST to `/api/pages/:id`. Each edit sends a complete page and the revision it was based on. The application supplies a same-origin header and a display name. Display names are editable, so they give no proof of identity.

The native [request handler](tutorial/workspace/app/main.blood.in) calls [`req.json_action<Page>(PAGE_BYTES)`](JSON-ACTIONS.md). The handler checks the method, origin, content type, JSON shape and byte limit. A create uses revision zero. An edit uses the latest revision the editor knows.

In [store.blood.in](tutorial/workspace/app/store.blood.in), `save_page` uses an immediate transaction to validate the parent chain, compare the revision, insert history and update search terms and links. This matters when two people simultaneously move pages into each other. One move can succeed and the second has to see the new parent chain. A failed write leaves the search results and history unchanged.

The [version store](REVISIONS.md) returns one of three outcomes.

| Result | Browser response |
| --- | --- |
| Saved | A new revision and its page, followed by a live notification |
| Conflict | HTTP 409 with the latest server page and revision |
| Missing | HTTP 404 when the requested page has no version |

## 4. Work in two windows

Give each window a different profile name by using separate browser profiles. Open the same page in both and edit one paragraph. Once the first window reports **Saved**, the second follows the change. After a disconnect, Folio asks for changes since the last index it applied.

When the browser starts leaving a document, Folio pauses its change stream and scheduled reads. It keeps pending saves separate. If you dismiss the browser prompt, or the destination returns HTTP 204 and leaves the editor open, Folio reconnects and checks for edits since its last cursor. A key or pointer action can prompt an earlier retry. In a visible, untouched tab the fallback waits five seconds and the next animation frame.

When the browser hides the old document on departure, Folio cancels pending background reads for changes, the current page, backlinks and comment counts. If the browser restores an open workspace from its history cache, Folio starts fresh reads straight away. It advances the cursor only after the index and any updated page have both arrived. A [browser test](tests/workspace_changes.py) holds the old responses until the restored page shows a newer edit. Private workspaces require a fresh access check on return.

The [application](tutorial/workspace/public/app.js) creates one [draft](DRAFTS.md) per active page. It stores unsent edits and their base revision in a per-tab journal. A pending save coalesces later edits. When you switch away, Folio sends an edit that is still waiting for the save timer. It leaves a failed save in the journal. A lost reply can mean the server has already saved your edit. Check the latest version, use **Retry** or open **Recover local drafts** in the workspace settings. [Server-sent events](EVENTS.md) carry the page ID and revision, so clients can fetch current data after missed notifications.

In the Network panel, find `GET /api/pages`. The [index handler](tutorial/workspace/app/changes.blood.in) returns the complete `{space, pages}` index with an `X-Folio-Cursor` header. The browser checks `GET /api/changes?after=…&watch=…` when the stream opens, after an event and on reconnect. This covers edits between the first response and opening the stream. Rename another page and watch for a single updated row. If the watched page has new comments, `X-Folio-Discussion: 1` tells the editor to refresh its discussion.

The server keeps 64 events. An expired cursor or a restart returns the complete index. For new pages the response includes the page count in `total`. Otherwise `total` is zero. An import sends one event for a batch, so the browser fetches the full index if the count disagrees.

In an open workspace, check the Network panel’s transfer size against the decoded size. Large index and change responses [negotiate gzip](FILES.md#public-json) when the browser supports it. Each response uses the current snapshot and carries `Cache-Control: no-store`. Small updates under 1,024 bytes and private workspace data stay uncompressed.

After the first index, the editor sends its database ID in `X-Folio-Space` on API reads and writes. Restarting on the same database preserves the ID. A different workspace rejects a bound request with HTTP 412, even if the page ID and revision match. The editor stops and asks you to reload. Older clients can omit the header. Sending it twice returns HTTP 400. The event stream only signals changes and ordinary image URLs use a digest of the file contents, so neither needs a custom browser header.

Try changing two different paragraphs before either copy saves. [The merge function](tutorial/workspace/public/merge.js) compares the common base, the local page and the server page. It can combine edits to distinct blocks or record properties. The result goes through the same conditional save. If both editors change one block, Folio lets you compare, use the server copy, keep your edits or save a separate page.

Folio merges edits at block level. Two changes to the same paragraph need review. In the open workspace, local recovery uses an unencrypted journal scoped to one workspace and browser origin. The display names in this mode are self-reported.

## 5. Make a database

Open **Templates → Project tracker**. Add a new record, then use the plus button in the table header to add a number property. Open the record, change that number, return to the database and sort by the new column. In another note, type `/linked` and choose the same collection.

A database is a page with an array of fields. Its immediate children are separate pages. Each cell refers to a field by ID, so renaming a column keeps the values. [tables.js](tutorial/workspace/public/tables.js) renders the same records as a table or grouped board. Favourites, sort order, filters and appearance are browser preferences.

To test transfer, choose **Database options → Export view as CSV**, then **Import → CSV database**. Folio creates an independent set of records. The [batch handler](tutorial/workspace/app/imports.blood.in) creates the collection and up to 200 rows together. A duplicate page ID or invalid record rolls back all earlier rows, including their history and search entries.

## 6. Keep a record

Select text and click **Comment on selection**. Reply from the other browser and resolve the discussion. The [thread](tutorial/workspace/app/discussion.blood.in) keeps the block ID and the quoted passage. The [image store](tutorial/workspace/app/media.blood.in) retains original uploaded bytes so an old version can still show its cover.

Choose **Page options → Version history**. Restoring a version saves another revision of that page. Individual records, images and discussions have their own lifetimes. To back up a complete workspace, stop the server and copy its SQLite database and any companion files.

## 7. Build and check

Stop the development server, then run these commands from the project directory.

```sh
plasma test
plasma build
./bin/app
```

The standalone app needs the binary, its `public/` files and the initial `data/` directory. The browser editor, fonts and icons ship locally. No remote font or JavaScript service is needed. See [Folio’s operating limits](tutorial/workspace/README.md#data-and-limits), the [browser component licences](tutorial/workspace/public/third-party.txt) and the [development checks](CONTRIBUTING.md#test-folio).
