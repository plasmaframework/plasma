# Replaying the Remix guides

Use the pinned development dependencies and browser interpreter from [Contributing](CONTRIBUTING.md). From the checkout root run `python -B tests/guide_workflows.py`. Add `--chapter 04` to select a guide and `--engine chromium` to focus its browser examples. Run [animation](tests/animation.py) separately. See the [register](COMPATIBILITY.md) for the scope of each result.

The [driver](framework/parity/blood-workflows.mjs) verifies the guide text, heading and example counts. It assembles the examples separately in a reference consumer and a consumer installed offline from the [Blood exporter](MODULES.md). It substitutes package names and relative compiled module extensions, supplies the missing application files and wraps incomplete snippets in their stated context. A chapter fails if any example goes unused. The packages are already installed for the shell examples. Only local fixture commands run. No chapter installs tools, downloads browsers or runs a command through a shell assembled from a guide.

The generated Blood server runs with an empty executable search path on a disposable loopback port. Only the named test files and fixture actions are reachable. The development driver compiles TypeScript and bundles the browser entry in a private directory. It compares real browser behaviour with the pinned package on the same engine. A Fetch example running in the development driver exercises the exported ECMAScript modules. Native handler tests have separate entries in the register.

## Start here

[Chapter 01](framework/parity/blood-start-guide.mjs) calls the installed project generator with a trusted absolute CLI path. Each edit stage gets an independent module URL within that project. The driver supplies the omitted document and middleware wiring, combines the partial code blocks and bundles just the browser entry. It checks the missing record, incomplete action, invalid schema and browser validation before saving. All three browsers must report a disabled button, a single POST, a 303 and a GET without losing page state. The JavaScript guide listener is bound to ephemeral loopback.

## Routing and controllers

[Chapter 02](framework/parity/blood-controllers-guide.mjs) exercises explicit and shorthand definitions, optional path and query fields, a mounted route map, a restricted resource and a nested edit controller. It checks two form encodings, HTML escaping, typed JSON, cache control, the response location and the distinction between a missing route and a rejected method. The [paired ownership comparison](framework/parity/guide-controller-scopes.test.mjs) also runs with this chapter.

## Request handling

[Chapter 03](framework/parity/blood-request-guide.mjs) needs Node, Bun, Deno and workerd. Select the three alternate executables on the search path or set `BUN`, `DENO` and `WORKERD`. The Ubuntu replay used Node 24.22.3, Bun 1.4.4, Deno 2.9.10 and workerd 2026-12-25. Each starts on an ephemeral loopback port with the same Fetch application. Tests check paired requests, concurrent context isolation, a stream paused until a second request releases it, and a disconnected client. A timeout cannot satisfy the cancellation assertion.

The guide's Node listeners use the original client address, configured proxy and error hooks. Separate middleware cases check early rejection, timing output, access logs, compression and request IDs. The Worker remains local throughout.

## Rendering UI

[Chapter 04](framework/parity/blood-rendering-guide.mjs) uses two albums, a local route map, a lookup and a page component to complete the controller. It checks request status, headers, missing data, HTML escaping, trusted markup, context, the document shell and a feed. In Chromium, Firefox and WebKit the examples exercise independent state, live props, keyed filtering, labels, storage, effect cleanup, CSS layers, responsive styles, hover and keyboard interaction. The timer test records installation and disposal without waiting for a tick.

## Interactivity

[Chapter 05](framework/parity/blood-interactivity-guide.mjs) starts with a normal form. The examples retain a title edited before hydration, then submit a blank title, show the validation response and retry. A real Blood handler parses multipart data, returns a 422 or builds the location for a 303, and serves the destination. Request gates let the test examine the disabled button before each response. The comparison checks that every generated hydration identifier is unique and points to the correct serialised props before comparing markup.

Other steps cover a client-only root, post-render focus, scrolling, controlled and keyed edits, a cart model, observation and timer cleanup, superseded searches, prefetch, navigation, optimistic rollback and a long-press mixin. The search transport deliberately releases aborted results. The pointer test advances only the example's 500 ms timeout. The browser build keeps native import attributes.

## Streaming UI with frames

[Chapter 06](framework/parity/blood-frames-guide.mjs) supplies the omitted recommendation lookup, view and document. The server reads a fallback before allowing a pending frame to finish. The browser runs the same album controller in an SPA with no album requests to the server. The SPA uses the album submap as its root because a controller owns only its direct leaves.

The server-rendered version checks a superseded request, the named target and request headers, an edit that fails and one that reloads the region, and all three reload expressions. On engines with navigation interception the form and link also update the target without losing an unrelated edit. A [separate comparison](framework/parity/guide-frame-failures.test.mjs) checks HTML validation, failure reporting, retry and preservation of the previous content.

## Data and validation

[Chapter 08](framework/parity/blood-data-guide.mjs) builds the record store in two separate offline installations. It applies the migration twice, rejects a changed journal input, renders the seeded album through the database middleware and reads it after closing and reopening SQLite. The driver compares submitted values, missing and repeated fields, query defaults, a 20-row projection, ordered tracks, the inverse relation, a bound artist name with an apostrophe and write validation. A duplicate track must roll back the preceding album insertion. A later read and cascading delete must still work.

Run `python -B tests/guide_workflows.py --chapter 08 --databases` to add [local PostgreSQL and MySQL](CONTRIBUTING.md#reuse-local-database-images). The two drivers use separate databases per implementation. PostgreSQL also uses a serializable transaction. MySQL receives the disposable server's public key, bounded indexable IDs and a table-level foreign key. The driver never consumes an application’s database URL. After reversing the migration the launcher checks both database catalogues and journals with their respective SQL clients. The SQLite-only run compiles the network examples without connecting to them.

## Forms and mutations

[Chapter 09](framework/parity/blood-forms-guide.mjs) uses the preceding chapter's table, middleware and seed with a separate SQLite database for each run. The examples supply both versions of the controller, the page, schema, hydrated button and method override. A missing record, malformed form values, a file in a text field and a database error leave the row unchanged. Only the valid submission may update it.

Each browser exercises an ordinary POST and a PATCH sent by a form with JavaScript disabled. With the browser runtime loaded, the driver holds responses while checking the button after Enter and click. The validation response retains the attempted values and links the invalid year to its message. The redirect shows the stored row and refresh makes one more GET. The driver also settles individual navigation promises to check cancellation, late failure and retry without relying on network timing.

## Authentication and sessions

The pinned chapter is an outline with no code examples. The [chapter 10 driver](framework/parity/blood-security-guide.mjs) builds the same record store in each private installation. It distinguishes preferences, signed values, authentication and per-album permissions. The flow uses rotating keys, memory and filesystem storage, parsed credentials, flash messages, a synthetic external callback, stored tokens, refresh and logout. Tests cover CSRF headers and form fields, CORS, tokenless cross-origin checks, scheme order, HTML and frame failures, the wrong tenant, owner and role, and an invalid state change.

Separate installed comparisons cover all eight built-in providers, discovery, custom providers, cache, cookie and filesystem storage, callbacks, nested controllers and failure handling. Provider transport stays in the test process. The [native cache replay](tests/session_caches.py) exercises disposable Redis and Memcached servers. Each browser checks a trusted frame, escaped visitor text, reviewed application markup and a module loader restricted to a single local entry. WebKit reports an extra diagnostic for the refused cross-origin fetch. Both installations must produce the same diagnostic.

## Files and assets

[Chapter 11](framework/parity/blood-files-guide.mjs) builds the same example twice. Its asset server checks public, hidden, missing and denied files, a package import, a barrel, stylesheet dependencies, font and image URLs, preloads and the document import map. The three browsers execute the compiled cart and release-date code. The driver starts each Node hot supervisor with the documented loaders, verifies the child can compile both hot entries and closes the runner. Controlled callbacks separately check the order of frame reload and interval disposal. The production checks cover fingerprinting, source maps, cache policy, compile failure and shutdown.

The image transform uses a generated solid colour and the actual Sharp library. MIME validation for cover uploads uses the guide’s short signature examples. The controller removes orphaned objects on both a missing row and a thrown update. The same run checks byte ranges, a download disposition, streamed file bytes, tar and multipart readers. Use `--chapter 11 --s3` to rerun the cover workflow with two disposable buckets. It substitutes the loopback endpoint and fixture credentials, and refuses requests outside each bucket.

The [test packages](tests/guide-packages/package.json) pin date-fns and Sharp for this chapter and Vite for chapter 13. For a shared installation set `PLASMA_GUIDE_MODULES` to its absolute `node_modules` directory. No library or image from this test enters a generated application.

## Errors and cancellation

[Chapter 12](framework/parity/blood-errors-guide.mjs) supplies runnable cases for all eight outline headings. Compare expected HTTP responses with thrown failures, inner and outer boundaries, a replacement error response and the default 500 over a real socket. Abort before dispatch and during middleware or a handler. Work already in progress settles before dispatch ends and the next handler stays idle.

The stream and browser cases preserve a committed fallback, report failed hydration once, recover in the same app and check task, event, ref and component lifetimes. The linked server and router tests also cover pending render work and method selection.

## Testing

[Chapter 13](framework/parity/blood-testing-guide.mjs) writes the pinned project files into two private consumers. It invokes each installed CLI through a local npm script. The tests exercise a data helper, HTML, a real form and redirect, uploaded file bytes, separate session stores, a JSX favourite button, a loopback editor and Vite preview. The full configuration runs twelve checks including both configured browsers. The focused commands select server, browser and end-to-end files independently. Watch mode checks a real edit and exactly two setup and teardown cycles, including Vite’s own changes to the build directory.

TypeScript checks run separately. The default coverage run must pass the guide’s thresholds and write an LCOV report with application files. A separate CI configuration limits coverage to the data helper and requires every branch. Running only the lookup of an existing album must then fail the threshold.

## CLI and tooling

[Chapter 14](framework/parity/blood-tooling-guide.mjs) follows the installed commands for all ten outline headings. The actual pinned starter uses `NODE_ENV=test remix test` even though the outline describes Node’s test runner. See the preceding chapter for the full browser, server and end-to-end workflow. The Plasma CLI generates a Blood app and can inspect a separately supplied TypeScript project with an explicit loader. Both inspections report missing controllers. Repair creates a missing route file and leaves unresolved ownership visible.

The TSX loader executes a relative TypeScript import and JSX, including a deliberate type error caught separately by TypeScript. TypeScript path aliases and missing relative extensions still fail at execution. Output and exit handling remain with the caller. Injected terminal streams capture cursor movement, styles, errors and disabled colour.

## Production

[Chapter 15](framework/parity/blood-production-guide.mjs) starts the same [TypeScript service](framework/parity/blood-production-host.ts) through each installed loader on an ephemeral loopback port. Invalid configuration fails before opening a database. The first process migrates SQLite, serves a fingerprinted script, writes a signed session and stores an upload. The next process verifies the same session and data and applies no further migration. Both use private persistent directories within the disposable fixture. This exercises a restart on a single machine. The [cache](tests/session_caches.py) and [bucket](tests/s3.py) fixtures cover other storage services.

The driver checks fixed public origins and an isolated trusted proxy, structured request IDs and counts, generic failure responses, readiness, personalised HTML, validators, byte ranges, existing encodings and cache rules. A compressed event must arrive before the stream ends. Disconnecting cancels the request. Both shutdown signals arrive during an in-flight database operation. The service refuses new work, finishes that operation, closes the asset server and database and exits once. The companion tests exercise TLS on loopback and cancellation and error reporting in the component renderer.

All production checks stay local. A deployment requires its own configuration review, approval and smoke request.
