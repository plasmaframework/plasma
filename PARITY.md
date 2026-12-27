# Comparing Plasma with Remix 3.5

This development checkout after 0.1.0-alpha.3 implements a subset of the Remix workflow in Blood 0.0.24. The development fixtures run `remix@3.5.0`. The frame comparison uses `@remix-run/component`. The control comparisons cover button, toggle, tabs, accordion, dialog, listbox, popover, menu, select, combobox, autocomplete, tooltip and toast behaviour from `@remix-run/ui@0.16.0`. The compiled CLI, generated apps and production servers run independently of those packages. The checks below cover selected behaviour. They do not establish compatibility across the Remix packages or UI controls.

The [fixture import index](IMPORTS.md) links package paths to the development comparisons that reference them.

## What to check before moving an app

| Area | Compared with the pinned reference | Boundaries in Plasma |
| --- | --- | --- |
| [Route matching and links](ROUTING.md) | 53 declarations, 191 requests, 59 links and 16 invalid declarations. Also [450 first-value lookups](framework/parity/blood-query.mjs) in memory. The cases include precedence, HEAD and 405, nested optional segments, escaped dots and slashes, terminal wildcards, repeated search keys and URL generation. | Routes receive origin-form paths and queries. Host, protocol and port patterns are outside the API. Both HTTP servers return 400 for `/files/%ZZ.json`. For `/assets/sky.` only the concurrent server returns 400. The serial server returns 404. Both in-memory routers return 404 for both paths. |
| [Joined routes](ROUTING.md#combine-two-route-patterns) | [30 joins and 42 links](tests/pattern_join.py), 207 requests per adapter, including competing GET matches and method refusals. 14 invalid declarations. | Two local patterns at a time. Ten extra restrictions include origin, name and wildcard checks. The public API compares precedence through dispatch. |
| [Resource routes](ROUTING.md#register-a-collection-or-a-singleton) | [11 declarations and 85 links](tests/resources.py), 336 requests per adapter and ten shared refusals. Includes grouped collections, singletons, action filters, aliases and PUT updates. | Runtime maps only. Eleven extra local refusals cover selector, identifier, alias and size checks. |
| [Media, language and encoding choices](PREFERENCES.md) | [441 combinations](tests/preferences.py) for selecting, ranking and merging `Vary` fields against four pinned Remix classes, on both HTTP servers. | Read-only weighted choices. Nine parameter and three malformed `Vary` differences. At most 128 ranges and 8,192 bytes across values for a field. |
| [Conditional requests](CONDITIONS.md) | [216 cases](tests/conditions.py) for an existing representation against the locked `IfMatch` and `IfNoneMatch` classes, through both servers. | Six explicit differences. A further 16 list checks include nine differences. Thirteen date cases on Plasma. A write still needs an atomic version check. |
| [File responses](FILES.md) | 365 inputs including six documented weight differences through `Router.fetch`, serial HTTP and concurrent HTTP, repeated on both HTTP adapters with prepared assets. These compare methods, status, conditional requests, headers, ranges, coding selection and the decoded body. | Register each path explicitly. Generic downloads default to byte ranges. Remix negotiates compression for `application/octet-stream` by default. With an equal date in `If-Range`, Plasma returns the whole file and Remix returns a range. Plasma keeps its cache policy and any representation variation on 304, and sends `no-store` on errors. Only single ranges and buffered gzip are available. |
| [Public JSON](FILES.md#public-json) | [16 GET and HEAD outcomes](tests/public_json.py) for gzip, identity and unacceptable encodings against the pinned compression middleware. | Public buffered JSON only. The application opts in. Protected workspaces skip this path. |
| [Browser controls](CONTROLS.md) | [158 control observations](tests/controls.py) per engine across Chromium, Firefox and WebKit. Pointer and keyboard activation, disabled controls, submitted inputs, selection, focus, updates and change events. | DOM controllers on authored HTML. Component contexts, mixin signatures, automatic IDs and server rendering are outside this comparison. |
| [Inline dialogs](DIALOGS.md) | [140 paired observations](tests/dialogs.py) per engine in 13 workflows across Chromium, Firefox and WebKit. Six change reasons, three modes, vetoes, keyboard focus, animation and disposal. Additional Plasma checks cover replacing or removing a controller. | Authored HTML panels in one document. No nested dialog ownership, portals, shadow roots or component mixins. |
| [Standalone listboxes](LISTBOX.md) | [101 paired states](tests/listbox.py), including two differences in Backspace handling, per engine in Chromium, Firefox and WebKit. Keyboard and mouse input, typeahead, disabled and hidden choices, reference methods, controlled updates, focus and disposal. | Single selection only in the pinned UI. Plasma handles Backspace, lets both Tab directions leave the control and sets `aria-activedescendant`. Multi-selection has separate Plasma checks. |
| [Menus and popovers](MENUS.md) | [321 paired states](tests/menus.py) per engine. Commands, checked items, pointer, keyboard, nested menus, dismissal and portal traversal. | 305 match exactly. Plasma labels closed inline menus earlier in 13 states and keeps document order after submenu selection in three. No cross-document portals or modal focus trap. |
| [Select and suggestions](CHOICES.md) | [307 paired observations](tests/choices.py) per engine. Select, ID-backed combobox and free-text autocomplete, focus, form values, keyboard and asynchronous results. | Eleven observations cover five documented differences in initial focus links, dismissal, hidden fields, filtering and re-enabling. Single selection. |
| [Tooltips and toasts](TOASTS.md) | [272 paired states](tests/notices.py) per engine. Store, timing, focus, actions, group handoff and placement. | Two additional checks document held and composing Escape. Folio opts into inline announcements. No physical screen reader claim. |
| [Rendering and hydration](VIEWS.md) | [16 Shelf states, ten refresh and reset states and 12 field states](tests/views.py) per engine plus setup, task, batching and disposal traces. Early event replay, submitted fields, checked state, reset, focus, selection and keyed reordering. | The caret on a shortened, unedited field can differ after refresh. Typed Blood server templates and an opt-in client entry. HTML subset with one owner per tree. No general JSX, nested interactive owners or arbitrary mixins. |
| [Frames and navigation](FRAMES.md) | Compare frame handles, form fields and encodings, navigation, named targets, lazy reads, overlapping GET visits and selected failure paths in Chromium, Firefox and WebKit. Compare the streamed shell, markers and completion order separately. | Mark links and forms explicitly. A whole-page update requires a matching view. Scripts and styles stay in place. A write must use the local redirect helper to request a follow-up GET. A replacement is limited to 256 KiB. |
| [Reading JSON](JSON-ACTIONS.md) | Eight successful JSON values and seven invalid JSON responses agree with a Remix route after form middleware, in memory and through both HTTP servers. | Plasma checks the media type, charset and UTF-8 bytes. The comparison includes three stricter rejections. Use typed records to reject duplicate known fields. |
| [Forms and actions](ACTIONS.md) | Named actions, validation, middleware order, redirects, conflicts, rejected writes, repeated controls and multipart forms. | The standard listener buffers bodies with an 8 KiB default limit. The native HTTP parser can reject malformed targets before a handler runs. |
| [Streaming multipart and file storage](UPLOADS.md) | [60 forms](tests/upload_stream.py) with Content-Length and one-byte HTTP chunks. [42 forms](tests/uploads.py) on the buffered path. Stored metadata, cancellation, replacement, reopening, prefix pagination and deletion. | One selected action on a dedicated HTTP/1 listener. The handler receives validated temporary files and produces a buffered response. Filesystem layout and cursor bytes differ. |
| [S3-compatible storage](S3.md) | [Two-way MinIO replay](tests/s3.py) over loopback HTTP and HTTPS with metadata, content digests, two listing pages, cancellation, streaming and multipart writes. Local service errors include an HTTP 200 with an error body. | Optional package. Single-hop path-style requests and a configured signing region. Different write return value, filename rules and handling of spaces in listings. No cloud account or public TLS test. |
| [Development updates](HOT.md) | The pinned watcher’s direct and transitive targets, error recovery and reload for an unclaimed script, including a helper shared with a component. Harbour checks live drafts, selection, listener cleanup and polling on return to a visible tab in three engines. Chromium also checks a real freeze and resume. | Plasma polls registered assets, follows literal local module imports and updates participating components. It has no general JavaScript compiler or `import.meta.hot` API. |
| [Authentication and request policies](AUTH.md) | [60 outcomes](tests/auth.py) covering 19 authentication cases, 17 CORS, nine CSP and 15 signed session cases. Browser checks cover nonce execution and access from a second origin. | Application-supplied verifiers. CORS starts closed. Session storage is replaceable and uses fixed fields. No OAuth or OpenID Connect flow. |
| [Sessions and CSRF](SESSIONS.md) | 54 outcomes, including 20 refusals, covering login, next-request notices, revocation and logout. The 18 shared-store cases run with rollback journalling and WAL. | Plasma signs an opaque identifier tied to one configured origin and keeps a fixed session record in SQLite. Cookie formats and storage adapters differ. Overlapping requests can both see a pending notice with the Remix file adapter. Plasma consumes it once. |
| [Column selection](PROJECTION.md) | [25 cases](tests/projection.py) against Remix `query.select` with `find` and ordered `all`, including six refusals. | Up to 128 explicit fields. Six differences checked separately for duplicate names, case, empty aliases, sorting by an aliased name and scalar nulls on single and composite keys. |
| [Counts and existence](COUNTS.md) | [46 filter cases](tests/counts.py) through both `count` and `exists`, including four refused filters and nine cases after edits. Three differences checked separately. | The equality filter accepts each field once and requires a matching catalogue entry. Additional predicates are covered separately. No joins or grouping. |
| [MySQL](MYSQL.md) | [74 paired operations](tests/mysql.py) on MySQL 8.4 plus independent SQL checks. Bound values, generated IDs, schema, composite keys, savepoints, rollback, migrations and lock contention. | Optional MariaDB Connector/C. Signed 64-bit integers can arrive as text in mysql2. DDL and its journal entry can commit separately. One connection, bounded results, no pool or general query builder. |
| [PostgreSQL](POSTGRES.md) | [74 paired operations](tests/postgres.py) on PostgreSQL 18.7 with independent `psql` checks. Bound values, identities, schema, complete keys, rollback, savepoints, journal and lock behaviour. | Optional `pg` workspace. Signed 64-bit numbers remain integers. Compares error categories and timestamp meaning. One connection, one statement per migration, bounded rows after driver buffering. No pool or general query builder. |
| [SQLite comparisons](PREDICATES.md) | [417 requests](tests/predicates.py) covering 13 scalar, set, range, pattern and null operators. Each checks rows, count, existence and four parents’ groups. The 415 distinct input and fixture pairs include seven refusals and five reads after edits. Six differences checked separately. | Up to 128 predicates and 1,000 operands joined by `AND`. No nested logic or column comparisons. |
| [Direct relations](RELATIONS.md) | [54 cases](tests/relations.py) for `hasMany`, `hasOne` and `belongsTo`, including filters, ordering, pagination per parent, ten refusals and four cases after edits. Seven differences are checked separately. | One explicit integer or text key on each side. Up to 1,000 source records and 10,000 rows across groups with a 16 MiB field cap. Empty groups represent missing to-one results. Use explicit keys. |
| [Two levels of relations](NESTED.md) | [59 nested cases](tests/nested.py) across all nine pairs of direct link kinds. Includes nine refusals, four reads after reopening and eight separately recorded differences. | Up to 1,000 parents and 1,000 middle rows. Both levels share a budget of 10,000 returned rows and 16 MiB of fields. No inference, composite keys or through links. |
| [Through relations](THROUGH.md) | [68 cases](tests/through.py) for paging a join table, ordering target rows, repeated links, 11 refusals and five reads after edits and reopening. Nine differences tested separately. | Two explicit has-many links. Up to 1,000 middle rows across all pages. The middle and target groups share the row and field limits. |
| [Ordered lists](FIND-MANY.md) | [32 cases](tests/find_many.py) against Remix `db.findMany` with equality and null filters, mixed sort directions, limits and offsets. Includes five empty lists and six refusals. | Explicit ordering and a 1,000-row cap. Single table, exact names, no relations, column conversions or hooks. |
| [Primary-key lookups](LOOKUP.md) | [33 cases](tests/lookup.py) against Remix `db.find` and table declarations. Includes named blob keys, nine misses and seven refusals. | Requires a declared SQLite primary key. Two scalar blob differences checked separately. No relations, column conversions, result hooks or general query builder. |
| [Create one row](KEY-WRITES.md#create-a-row) | [34 cases](tests/key_writes.py) against Remix `db.create` with `returnRow: true`, including 15 refusals. Checks defaults, generated and composite keys, triggers, reference checks and persisted values. | Four differences cover omitted and null keys, an undeclared key and rollback of a trigger’s log. No automatic timestamps, hooks or related rows. |
| [Batch inserts](CREATE-MANY.md) | [36 cases](tests/create_many.py) against Remix `db.createMany` with `returnRows: true`, including 17 refusals. Checks mixed fields, defaults, conflicts, triggers and deferred references. | Up to 1,000 rows in one statement. Six differences cover undeclared or null keys and rollback when a trigger skips rows. |
| [Primary-key writes](KEY-WRITES.md) | [41 cases](tests/key_writes.py) against Remix `db.update` and `db.delete`, including 15 refusals and two triggers. Each operation checks the stored rows against independent SQL. | A complete, non-null key. Seven separate differences cover extra fields, key edits, nulls and scalar blobs. No automatic timestamps or table hooks. |
| [Filtered writes](FILTERED-WRITES.md) | [70 cases](tests/filtered_writes.py) against Remix `updateMany` and `deleteMany`. Includes 16 refusals, ordered pages, composite keys, triggers, deferred references and a check of every stored row. | At least one condition. Eight differences for limits, keys, repeated filters and page selection. No custom callbacks. |
| [SQLite inspection](SCHEMA.md) | [128 calls](tests/schema.py) to `hasTable` and `hasColumn`, including 16 unknown-schema errors. | Main database only. Metadata snapshots are Plasma extensions checked against direct SQL. The native driver refuses the expression-index fixture. |
| [SQLite migrations](MIGRATIONS.md) | [50 calls in UTC](tests/migrations.py), including 12 refusals. Both drivers reopen independent journal files and alternate on a shared third file. Checks cover planning, targets, drift, recovery, down scripts, timestamps and batch IDs. | Four separate status reads check how Remix interprets UTC text in Sydney. Explicit decimal IDs and transactional SQL. No directory discovery, migration registry, reset command or network dialect. |
| [Packages](PACKAGES.md) | Selected Fetch and SQLite workflows and the seven-lesson Cirrus app, including invalid inputs, [date ranges across archive restarts](tests/history_windows.py) and journal writes. | The database layer exposes bound SQLite statements. A complete table API, schema generation and network database adapters remain separate work. |

The route compiler indexes literal paths and eligible prefixes. It holds capture offsets while matching, then allocates the named parameters for the winner. The allocation test isolates that binding step. It cannot predict end-to-end request time.

## Checks specific to Plasma

- [The optional revision worker](REVISION-WORKER.md) checks short edits and ordinary dispatch on the same connection. [An independent application](tests/revisions.py) covers admission, cancellation, result counts, shutdown and fallback. The [journal test](tests/journal.py) races a small edit, a 500-character edit and a frame edit for the same version.

- [Folio](FOLIO.md) uses the editor, revision and event APIs in a generated application. [The browser and HTTP checks](tests/workspace.py) include simultaneous edits, selections during remote edits, local recovery, late history responses, restoring the last page, live discussions, table and board views, [keyboard and touch controls during remote changes](tests/workspace_controls.py), multiline transfers, uploads and restart persistence. These application results are separate from the Remix reference counts.

- The [first document checks](tests/workspace_opening.py) verify Folio's native HTML preview and conditional reuse of the first page. They compare the starter with its own API and static fallback. They do not test a Remix component renderer.
- The [index replay](tests/workspace_changes.py) covers late replies, bounded change history, reconnects and switching databases. The [membership checks](tests/workspace_access.py) and [native reader](tests/viewer.py) cover restricted access, expiry, revocation and read-only navigation in Chromium, Firefox and WebKit. The browser-only Studio keeps its own local data.

- [Editing](EDITING.md) combines a typed conditional write, bounded SQLite history, browser drafts and server-sent events. The integration test races two writes and covers explicit conflict choices in all three browsers, reload recovery and a restart. These features have their own contracts.
- **Harbour** exercises a fare update during a pending timetable, Back and Forward across two boards, a preserved trip note, a failed GET with no second attempt, and the full board without JavaScript. Frame lifecycle tests cover replacement, cancellation and restoration of an interrupted lazy read.
- **Airspace** checks the generated disk and single-executable servers, a static subdirectory and a module worker with a page fallback. The replay checks compare the original IDs and observations by digest, all 288 timeline positions, interval coverage, interrupted reads and a corrupt cached part. These are application tests.
- **The guides** compare the hosted and offline readers at four viewport widths. The browser checks measure the space reserved for screenshots before and after deferred loading.

The [object storage comparison](S3.md#reproduce-the-checks) requires a local MinIO executable. It uses temporary credentials and its own empty directory. Pass `--tls` to repeat the bucket checks over HTTPS with a temporary authority.

The [MySQL comparison](MYSQL.md#limits-and-verification) uses MariaDB Connector/C and a pinned MySQL 8.4 image. The generated [MySQL](tests/mysql_app.py) and [PostgreSQL](tests/postgres_app.py) apps test a duplicate second insert, atomic rollback and the next request over HTTP. These app checks are separate from the 74 paired operations for each adapter.

The [PostgreSQL comparison](POSTGRES.md#limits-and-verification) needs a cached Blood package and a local Docker image. Run it separately from the SQLite checks.

## Replay the focused comparisons

Follow the [contributor setup](CONTRIBUTING.md) in this checkout. Install the pinned development dependencies and Playwright engines, fetch both Blood workspaces and rebuild the CLI whenever its embedded sources change.

```sh
blood run plasmac.main -- bundle
python -B tests/routing.py --all
python -B tests/routing.py --alloc
python -B tests/files.py
node --test framework/parity/blood-imports.test.mjs
node framework/parity/blood-imports.mjs --check
python -B tests/preferences.py
python -B tests/conditions.py
python -B tests/controls.py
python -B tests/dialogs.py
python -B tests/listbox.py
python -B tests/menus.py
python -B tests/choices.py
python -B tests/notices.py
python -B tests/json_actions.py
python -B tests/hot.py
python -B tests/uploads.py
python -B tests/upload_stream.py
python -B tests/upload_policy.py
python -B tests/sessions.py
python -B tests/auth.py --browsers
python -B tests/migrations.py
python -B tests/schema.py
python -B tests/lookup.py
python -B tests/key_writes.py
python -B tests/create_many.py
python -B tests/filtered_writes.py
python -B tests/find_many.py
python -B tests/counts.py
python -B tests/predicates.py
python -B tests/relations.py
python -B tests/nested.py
python -B tests/through.py
python -B tests/projection.py
python -B tests/drafts.py
python -B tests/draft_store.py
python -B tests/frames.py
python -B tests/views.py
python -B tests/streams.py
python -B tests/airspace_delivery.py
node --test framework/parity/airspace.test.mjs
```

The [route fixture](tests/routing.py) checks the two HTTP rejections explicitly. The [file fixture](tests/files.py) treats weak tags as opaque, compares decompressed payloads and asserts each intentional response difference. Use the guide-specific commands in [CONTRIBUTING.md](CONTRIBUTING.md) for installed consumers, browser journeys and real generated apps.
