# Plasma

A web framework written in [Blood](https://blood-lang.org/), with [Remix 3.5](https://docs.remix.run/) as its design reference. Define named routes, return HTML or JSON, and test the same request handler in memory or over HTTP.

[Try Folio](https://plasmaweb.dev/studio/) · [Build Folio](https://plasmaweb.dev/folio/) · [Play the Airspace tour](https://plasmaweb.dev/globe/#tour) · [Airspace tutorial](https://plasmaweb.dev/airspace/) · [Get started](https://plasmaweb.dev/start/) · [Framework guide](https://plasmaweb.dev/docs/) · [Cirrus tutorial](https://plasmaweb.dev/tutorial/)

> **Developer alpha.** Plasma and Blood are experimental. [Blood’s ownership checker has known gaps, and its cryptography and TLS are unaudited](https://github.com/anomalyco/blood/blob/v0.0.28/.github/SECURITY.md). Use disposable data and keep this out of production.

**Plasma v0.1.0-alpha.6** uses Blood 0.0.28. Check your setup with `plasma doctor --compiler --strict`, then run `plasma typecheck --app --watch` or `plasma test --app --watch`. [Upgrading an alpha.5 project](CONTRIBUTING.md#moving-to-blood-0028) also requires updating its package grants and lockfile.

**Plasma v0.1.0-alpha.5** added [native URL patterns](URLS.md), [streamed rendering](RENDERING.md), [typed browser packages](MODULES.md), [database pools](POSTGRES.md) and [Folio recovery](tutorial/workspace/README.md#notify-members-about-recovery). In a generated project, try `plasma routes --table` and `plasma doctor --strict`.

**Plasma v0.1.0-alpha.4** added [seven UI controls](FOLIO.md#shared-controls), [typed views](VIEWS.md), [streaming uploads](UPLOADS.md), [authentication](AUTH.md) and optional [PostgreSQL](POSTGRES.md), [MySQL](MYSQL.md) and [S3](S3.md) support. See [the comparison with Remix](PARITY.md) for tested behaviour and remaining differences.

The [optional Blood Web integration](integrations/blood-web/README.md) adds an interactive Status view to a new Folio app and exports a public sample for static hosting or Cloudflare Workers. [Try the filters](https://plasmaweb.dev/tide/folio/) or [follow the tutorial](https://plasmaweb.dev/blood-web/). The standard CLI and starters work without Blood Web.

For a record editor, [register a collection or singleton](ROUTING.md#register-a-collection-or-a-singleton), [filter the rows](PREDICATES.md) and [confirm a change](DIALOGS.md). If many clients edit the same journal, see how [Cirrus shares a commit](REVISION-WORKER.md) while checking each version.

The [comparison register](COMPATIBILITY.md) covers 131 public paths and [15 guide workflows](GUIDES.md). The current result is 130 verified paths and one [import map difference](BROWSER.md#import-map-differences). Some behaviours need an explicit compatibility option or an [optional client package](MODULES.md). Read [the migration notes](PARITY.md) before switching an application.

## Get started

[Folio](#run-folio) brings a page editor, linked databases and a project board to the CLI. It combines [typed JSON actions](JSON-ACTIONS.md), [document revisions](REVISIONS.md) and [autosave with local recovery](EDITING.md) so several people can edit the same workspace.

Explore [route patterns and reverse links](ROUTING.md), [conditional file responses](FILES.md) and [named frames](FRAMES.md). Watch [Airspace](#fly-around-earth-in-a-minute) start the tour from its first two hours of observations while the rest of the day downloads.

Try `plasma new harbour --stream` to change a fare without losing a trip note. The [comparison with Remix 3.5](PARITY.md) records which requests and browser interactions we checked, including the differences.

To develop apps, install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) and a native compiler and linker. On Apple silicon, install the Xcode Command Line Tools. On Debian 12 ARM64, install a C development environment, Clang 16 and LLD 16. Ensure `clang` is on PATH. A first build needs Git and access to the pinned Blood packages.

For Apple silicon or Linux with glibc on ARM64 or x86_64, [download Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6) and `SHA256SUMS`. The archives are unsigned. Compare the archive digest with its entry in `SHA256SUMS` using `shasum -a 256` on macOS or `sha256sum` on Linux. Extract it into an empty directory and add that directory to `PATH`. Keep the licences with the executable. Check that `plasma --version` prints `0.1.0-alpha.6`, then [start a small app](#start-a-small-app).

### Build from source

To build the CLI yourself, start in a new directory.

```sh
blood --version
git clone --branch v0.1.0-alpha.6 https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
plasma --version
```

Expect `0.1.0-alpha.6`. This builds a native CLI and three illustrated tutorials. Use the same terminal for the commands below. The CLI embeds the starter files, so you can take `bin/plasma` to a matching machine. Generating projects and applying lessons work without the compiler. Development, tests and builds need Blood.

### Start a small app

```sh
cd "$(mktemp -d)"
plasma new hello
cd hello
blood pkg fetch
plasma test
plasma dev
```

Open [the greeting](http://127.0.0.1:8055/hello/Sydney), edit `app/main.blood` and save. The browser reloads after a successful rebuild. A failed rebuild leaves the last working server running. Press Ctrl+C to stop.

The default port is **8055**, because it spells **BOSS** if you squint. This concludes the technical justification.

The [framework guide](site/docs.md) includes runnable examples for routes, forms, middleware, HTTP and SQLite. [Working with agents](site/docs.md#working-with-agents) includes a first prompt.

### Inspect a project

Use `plasma --version` to identify Plasma and `plasma version --blood` to print the required Blood version. Both commands work without a project or compiler.

If you started `plasma dev` before fetching packages and it prompts you to fetch them, leave it running. In another terminal, run `blood pkg fetch` in the project root. The local CLI checks the locked packages offline, initially after one second and then at intervals of up to five seconds. It retries the first build with your latest files once the packages are available. Ctrl+C stops the wait. A source error still waits for a corrected edit.

Use `plasma help dev` or `plasma dev --help` for the syntax and an example. Help works outside a project, even without Blood.

Run `plasma dev`, `plasma typecheck`, `plasma test`, `plasma build`, `plasma routes` and `plasma doctor` from the project root or a subdirectory. The nearest `plasma.json` selects the project. A broken descriptor stops the search. The compiler and development server run in the selected root, so the app still finds its data and public files. Outputs go under that root’s `bin/`. Run `plasma lesson` and `plasma skills install` in the root itself.

After `blood pkg fetch`, use `plasma dev --frozen --port 8056` to require the existing lock and cached packages on startup and after every edit. The same flag works with `plasma typecheck`, `plasma test` and `plasma build`. If you remove `package.lock`, Blood refuses the build. Restore the lock to resume. An already running server keeps the last working version. The flag applies to dependency resolution during compilation. The app can still make network requests.

For feedback on each save, run `plasma typecheck --app --watch --frozen`. Plasma asks Blood to check types and ownership, without starting a server, linking an executable or running the tests. Omit `--watch` for a single check, or `--app` to include unrelated workspace members. Add `--all-errors` to request all diagnostics. `--json` sends Blood’s report to standard output for each run. Watcher messages go to standard error. Press Ctrl+C to stop.

During an edit, run `plasma test --app` to select the app package (`app`, `cirrus` or `airspace`). Try `plasma test --app -k "dynamic route" --list` in a new hello app, then remove `--list` to run the match. Repeat `-k` to include several names. Keep `plasma test --frozen` as the full workspace check before sharing changes.

Keep the same selection running with `plasma test --app --watch -k "dynamic route" --frozen`. The first run starts immediately. Save a Blood source or test to run it again. If you save several times while tests run, Plasma finishes the current run and checks the latest contents once. An assertion failure or a filter that currently matches nothing leaves the watcher running. Press Ctrl+C to stop.

When a watched build, type check or test fails, look just above the final status line in the terminal. For example, `Edited since last run · "app/title.blood"` identifies the one file that changed. A syntax error in that file can also produce errors in callers. The hint compares the inputs of consecutive runs. It stays out of the JSON reports and the browser. There is no hint on the first run, after a rename or when several files changed.

Use `plasma test --watch` to run the whole workspace. For example, `plasma test --watch --list` follows the test inventory without executing it. New projects use the same file notifications and polling fallback as `plasma dev`. For a customised workspace, the whole-workspace watch asks Blood to list members offline, including test-only packages outside the app’s dependency graph. For workspace member patterns such as `libraries/*` and `plugins/**`, Plasma checks for new and removed package manifests. An ordinary source edit reuses the existing member list. A failed discovery keeps the last known locations and retries.

Add `--json` for Blood’s report. An assertion failure exits with 1. A name filter with no matches exits with 2. Use `--fail-fast` or `--release` when running tests. Neither applies to `--list`. With `--watch --json`, standard output contains a separate Blood report for each run. Watcher messages and the latest exit code go to standard error.

Use `source <(plasma completion bash)` in Bash or `source <(plasma completion zsh)` in Zsh after `compinit`. Press Tab to complete a command, starter, lesson number or flag. Completion works without Blood or a project. No files are installed in your shell profile.

In a trusted generated app, run `plasma routes` to print the named actions as a tree. Use `--table --verbose` to include each method, pattern, full name and owner, optionally with `--no-headers`. Use `--json` on its own for the root, entry path and tree. The CLI finds the nearest `plasma.json` and runs the project's route entry with Blood offline and frozen. Fetch the dependencies first. The generated entry builds the router without starting the server. Like any build, it can execute project code.

Change the default starter’s routes in `app/route_map.blood` and the handler in `app/main.blood`. Call `router.catalogue()` to inspect the validated declarations in a test. Groups in the printed tree follow dotted action names. Assets expose their request paths.

`plasma doctor` reads the structure and version markers without running Blood. Add `--strict` for a failing exit status on findings and `--json` for a machine-readable report. Run `plasma test` separately to check the actual program. With a current generated project and its other files intact, `plasma doctor --fix` can recreate a missing route entry from the starter. Recover any customised routes from version control first. The command leaves existing files alone.

Run `plasma doctor --compiler --strict` in a project you trust to verify the installed Blood version and cached packages. It runs `blood --version` and `blood pkg fetch --offline --frozen` at the project root. It does not build or run the app. If the dependencies are missing, use `blood pkg fetch` there and repeat the check. Add `--json` to include the `compiler` suite in a script. The plain `doctor` command remains available without Blood.

### Run Folio

[Open the browser demo](https://plasmaweb.dev/studio/) and try moving a project from **In progress** to **In review**. The demo saves to this browser. To share changes across devices, run the native app on a trusted network.

[![Folio with the Tide Studio projects grouped by status](tutorial/folio/screens/studio.jpg)](https://plasmaweb.dev/studio/)

[Build a launch checklist and progress report](https://plasmaweb.dev/folio/) in eight lessons. Start from the CLI below or [download the Folio project](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/folio-project.zip) and extract it with `unzip folio-project.zip -d folio` in place of `plasma new`.

```sh
cd "$(mktemp -d)"
plasma new folio --workspace
cd folio
blood pkg fetch
plasma dev
```

Open the [workspace](http://127.0.0.1:8055/) and [tutorial](http://127.0.0.1:8055/tutorial). Read the book offline at `public/tutorial.html`. The [editor walkthrough](FOLIO.md) follows a change from keystroke to committed revision.

Folio keeps the studio’s pages, images and version history in `folio.sqlite`. Use `FOLIO_EMPTY=1` with a new `FOLIO_DB` path for a blank workspace. In the default configuration anyone who can reach the server can read and edit the whole workspace. Use only disposable data on a trusted network. See [the starter guide](tutorial/workspace/README.md).

The CLI built from this checkout adds a [read-only view](FOLIO.md#1-create-the-app) at `/read` and [optional membership](tutorial/workspace/README.md#private-workspace-on-the-native-server) for the native server. The browser demo keeps its local storage model.

### Fly around Earth in a minute

[Play the one-minute tour](https://plasmaweb.dev/globe/#tour) or [follow eight lessons](https://plasmaweb.dev/airspace/). Airspace replays 25 December 2026 UTC using 1,237,756 sampled positions from [ADSB.lol](https://www.adsb.lol/docs/open-data/historical). The globe, Earth imagery, flight data and eight lessons are in the CLI.

The [track files](tutorial/airspace/data/README.md) now total 7.31 MB, down from 11.87 MB in alpha.2. The tour starts with the first 836 kB of tracks and the Earth imagery. All 98,082 flight legs keep their original IDs. Replace the scripts, index and twelve parts together when upgrading an existing deployment.

[![Airspace tracking a flight across North America on a globe of daily air traffic](tutorial/airspace/screens/world.jpg)](https://plasmaweb.dev/globe/)

For live snapshots, recordings and shared controls, generate the app below. You can also [download the finished project](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/airspace-project.zip) and run `unzip airspace-project.zip -d sky` in place of `plasma new`.

```sh
cd "$(mktemp -d)"
plasma new sky --airspace
cd sky
blood pkg fetch
plasma test
plasma dev
```

Open [the one-minute tour](http://127.0.0.1:8055/#tour) or the [tutorial](http://127.0.0.1:8055/tutorial). Press Play if your browser prefers reduced motion. Switch on **Light trails**, search for `UAL2112`, then choose **Share flight** to reopen that segment at the same time. To start from scratch, run `plasma new sky --airspace --lesson 1` in a fresh folder, then `plasma lesson 2` inside `sky`. Fetch packages again at lesson three.

Use **Pair devices** to share the camera and playback clock. For a phone on trusted Wi-Fi start with `HOST=0.0.0.0 plasma dev` and visit the computer’s LAN address on both devices. There’s one room per server with no sign-in. Everyone who can reach it can change the view and read the recordings.

**Live** requests a global snapshot of 19 airliner types. The [keyless feed](https://www.adsb.lol/docs/open-data/api) has a shared IP allowance. The server waits at least four minutes between attempts and keeps the last twelve snapshots in SQLite. Set `AIRSPACE_OFFLINE=1` to disable upstream requests. Use dedicated `AIRSPACE_FEED_DB` and `AIRSPACE_DB` files for snapshots and playback. The replay works offline. Gaps in reception, interpolation and inferred airport labels make this unsuitable for navigation or flight planning.

Stop the dev server and run `plasma build`. Copy `bin/airspace` to a writable directory on a matching machine and start it there. The final lesson embeds the complete replay and guide. Local room history and recordings stay in the original directory. Distribute the project’s `licenses/` directory with the executable. Keep the [data credits and open licence](tutorial/airspace/data/README.md) with the app.

### Build Cirrus

The [seven-lesson weather tutorial](tutorial/weather.md) starts with a single route and finishes with forecasts for 20 cities, comparisons, a 7,305-day Sydney archive and a SQLite journal. Follow it from lesson one or generate the finished app.

```sh
cd "$(mktemp -d)"
plasma new cirrus --weather
cd cirrus
blood pkg fetch
plasma dev
```

Open [Cirrus](http://127.0.0.1:8055/) and its [illustrated guide](http://127.0.0.1:8055/tutorial). The same guide works offline at `public/tutorial.html`. For the step-by-step version, run `plasma new lessons --weather --lesson 1` in a new directory and use `plasma lesson 2` inside `lessons` to advance. Run `blood pkg fetch` again at lesson five for SQLite. The CLI checks for conflicting edits before writing. Keep your own changes under version control.

### Try a starter

Enter the new directory, run `blood pkg fetch`, then `plasma dev`.

| Command | Try it |
| --- | --- |
| `plasma new harbour --stream` | Type a trip note and reverse the route. Watch the wharf and boarding details arrive separately. Edit `public/board.css` to try a live update. |
| `plasma new library --albums` | Save the same album in two tabs to exercise validation, redirects and conflict detection. |
| `plasma new parcel --uploads` | Inspect small files in memory or [stream a larger file](UPLOADS.md) to a private store and remove it. |

### Edit a record collection

[Sleeve](https://github.com/plasmaframework/album-editor) is a separate Plasma application. Its [tutorial](https://github.com/plasmaframework/album-editor/blob/main/TUTORIAL.md) takes you through named routes, form validation, conflicting edits and a new endpoint. The UI works with or without JavaScript.

### Add HTTP, SQLite or S3

Choose the packages when you create an app. They work independently of the weather example.

| Command | Includes |
| --- | --- |
| `plasma new feed --client` | Buffered HTTPS requests, JSON decoding and a fake client |
| `plasma new journal --sqlite` | Bound queries, transactions and savepoints |
| `plasma new inventory --client --sqlite` | HTTP and SQLite with their tests |
| `plasma new cloud --s3` | [Object storage](S3.md), including multipart writes, bounded reads and listing by prefix |

Use [the MySQL workspace](MYSQL.md) with MariaDB Connector/C for bound statements, savepoints, table operations and migration journals. The [notes API](examples/mysql/main.blood) demonstrates rollback and recovery in a generated app.

Use [the PostgreSQL workspace](POSTGRES.md) to try prepared queries, savepoints, primary keys and migration journals on a disposable server. It has its own lockfile, a runnable notebook and an [HTTP example](examples/postgres/main.blood) that shares one connection across workers.

The SQLite starter includes [migrations](MIGRATIONS.md) and [schema inspection](SCHEMA.md). Use the inspected table to [look up a primary key](LOOKUP.md) or [read an ordered page](FIND-MANY.md) with equality and null filters. For ranges, sets and patterns, add [predicates](PREDICATES.md) to the page. Both can [select and rename columns](PROJECTION.md). [Count matching rows](COUNTS.md) or check for a match using the same filters. Use [direct relations](RELATIONS.md) to fetch a page for each parent in a single target query, or [follow a second link](NESTED.md) to retrieve the children on each page. For a join table, [page the links first](THROUGH.md) and return a list of distinct matches for each parent.

[Create one row](KEY-WRITES.md#create-a-row) and use its complete declared key to [update or delete it](KEY-WRITES.md#change-or-remove-a-row). For an import, [insert several rows together](CREATE-MANY.md). To change a group, [filter the rows or select an ordered page](FILTERED-WRITES.md). For a shared document with an expected revision, use [document revisions](REVISIONS.md).

The [authentication and policy guide](AUTH.md) covers ordered sign-in methods, required routes, credential checks, cross-origin access and per-request script nonces. The generic `--sqlite` project includes a session adapter you can opt into.

For a protected application, see [signed sessions and CSRF](SESSIONS.md). The guide covers login, secret rotation, expiry and logout in a generated SQLite project.

See the [package guide](PACKAGES.md) for a runnable example. Each starter includes Blood sources, a lockfile and tests. Node, Rust and Python are unnecessary for building and serving your app.

### Hot updates during development

Run `plasma new harbour --stream`, enter the directory and start `plasma dev`. Type a trip note and leave the page open while you edit the source.

| File to edit | What happens in the browser |
| --- | --- |
| `public/board.css` | The replacement stylesheet loads before the previous link is removed. |
| `public/board.js` | Change the label in `TripNote`. The new function attaches to the same input and the old listeners are cancelled. |
| `app/main.blood` | The supervisor builds the new server. A successful replacement reloads the whole page and clears the draft. A failed build leaves the working server in place. |

The [development client](runtime/hot.blood) polls the same origin every 600 ms after the previous update settles. It revalidates registered files, skips unchanged bodies and follows [literal imports and re-exports](HOT.md) to the affected component entries. The [server](runtime/development.blood) also checks paths explicitly registered with `router.watch_template(path)`. Cirrus registers both of its HTML templates. Changing a template or a script outside the component graph causes a full reload. If an asset update fails during the same poll, the reload waits for a successful repair. Save drafts before changing these files. The watcher does not compile JavaScript or trace transitive imports.

For [component modules](#hydrate-a-component), export setup functions under stable names and keep mutable values on the supplied `state` object. A compatible edit carries over its own enumerable properties by shallow copy. Change an optional exported primitive `version` when a different setup should start with a fresh state object. The live DOM stays in place. Register event listeners with the supplied abort signal so they are removed on replacement. Keep module evaluation free of side effects. An import error, missing export or setup failure keeps the previous listeners active. Changes made by application code to the DOM or shared nested objects cannot be undone automatically.

The server reads `std.sys.Env` at startup. Include it when listing the effects of a custom wrapper around `serve`, `serve_concurrent` or `serve_pipeline`. The CLI sets a development flag and build identifier for its child process. Leave both unset for standalone use. Development reserves `/__plasma/dev.js` and `/__plasma/state`. Only browser document loads of uncompressed HTML with closing body or HTML tags receive the helper. Keep the normal same-origin script, style and fetch permissions. Scripting-disabled pages, pages with a base element, POST responses and downloads use manual refresh.

## Middleware and form actions

[Install a renderer](RENDERING.md) for a route or a whole pipeline. The [executable example](tests/render.blood.in) covers custom settings, document nonces, deferred frames and final response headers.

Run `plasma new library --albums`, enter the new directory and run `plasma dev`. The [album editor](tutorial/albums/README.md) uses a native form, preserves submitted values on validation errors and redirects to a GET after a successful save. A revision check prevents a stale form from overwriting a newer edit. It runs with browser scripting disabled. Use a private test directory. Anyone who can reach the server can edit these records.

### Follow the request

The [editor source](tutorial/albums/main.blood.in) supplies a `plasma.Pipeline` alongside its `plasma.WorkerApp`. Call `plasma.serve_pipeline` with the same arguments as `serve_concurrent`. The pipeline constructs a [chain](runtime/middleware.blood) inside each worker, keeping function pointers local. Use `router.fetch(req, chain)` for tests or pass the chain as the fifth argument to `plasma.serve` for a serial app. Omitting the chain preserves the original routing behaviour.

1. Create a chain with `plasma.Chain.new()`. Register steps with `chain.add(step)`. Global steps run in order before routing, including on paths that will return 404 or 405. The transport can reject an invalid or oversized request before middleware runs.
2. Register `chain.add(step, "save")` to run only after the router selects the named action. This step sees the route parameters. Add a shared step to multiple actions to reuse it across a controller.
3. A `.Before` function receives a mutable request. Return `.None` to continue or `.Some(response)` to end dispatch early. A `.After` function receives a mutable request and response. A paired `.Around` combines both. The dispatcher runs each entered leave function once in reverse order. A pair that returns early skips its own leave function. The outer steps still see the response, including the GET representation before a HEAD fallback removes the body.

Use `plasma.ContextKey<T>` with a unique name and optional fallback. `req.put(key, value)` checks the type at compile time. `req.has(key)` distinguishes a stored value from a default and `req.get(key)` returns an option. Each dispatch, including a nested fetch, starts with an empty context. Values use Blood’s JSON codec and are read back as copies. Keys share a slot by name, so reuse the same typed key definition. Keep large resources and database handles in service layers. Middleware callbacks are synchronous functions. Use the application handler for work that needs file, database or network services.

### Share a request with child tasks

Wrap the work in `provide { plasma.RequestScope.Bound(req) } { ... }` and declare `needs { plasma.RequestScope }` on functions that use it. The service starts with a copy of the request. `plasma.RequestScope.current()` returns a snapshot or an error if there is no active scope. In a test you can explicitly provide `plasma.RequestScope.Empty` to check that error.

Use `plasma.RequestScope.edit() { mut current => current.put(key, value) }` and check the result. Child tasks see each completed change. Keep the callback short. It holds the lock, so avoid I/O, waiting for another task or starting new work in it. A recursive read or edit returns an error. A nested binding restores its parent on return, including an early error. The original request remains independent. See [two simultaneous requests](tests/request_scope.blood.in) with child tasks and a nested handler.

### Submit a form

`router.form("/albums/:id", "edit")` registers GET `edit.index` and POST `edit.action`. Use `router.form_routes("/albums/:id")` for GET `index` and POST `action`. Pass `plasma.FormRoutes` as the second argument to `form_routes` to customise both names and the submit method. Earlier local code that passed options to `form` should switch to `form_routes`. Both routes support `router.href`. Use `plasma.redirect(path, 303)` after a write. The redirect helper accepts local absolute paths and defaults to 302.

Register `.Form {}` for ordered URL-encoded fields. Use `req.form.get` for the first value, `get_all` for repeated names and `has` for presence. An empty value differs from an absent field. The default limit is 1,000 fields within the router’s 8 KiB body cap. GET, HEAD and unrelated media types yield empty fields. By itself this decoder returns 415 for multipart requests.

For a native POST form with a hidden `_method` field, add `.MethodOverride {}` after `.Form {}` and before matching. Use `.MethodOverride { field: "verb" }` for a different field name. Only the first matching value is considered. A text value is uppercased in Unicode and must name a supported HTTP method. A file, an unknown method or extra whitespace leaves `req.method` unchanged. No override header is read. The editor checks the original submission before allowing overrides. Use `req.original_method()` to read the transport method later.

## Streaming responses and deferred frames

For a [complete HTML document](DOCUMENTS.md) use `plasma.html_response`. Its stream variant checks the first chunk for a doctype. For an existing fragment or raw download use the byte stream below.

Run `plasma new harbour --stream`, enter `harbour` and run `plasma dev`. The [sample ferry board](tutorial/stream/README.md) shows its route first. The wharf appears with a second lookup for boarding access while the timetable loads independently. Try reversing the route, using Back and Forward, following **View full board** with scripting disabled and downloading the CSV. All data is illustrative.

The [complete handler](tutorial/stream/main.blood.in) uses `plasma.Workers { producers: 2 }` with `serve_concurrent`. The same setting works with `serve_pipeline`. Producers are separate from request workers, so a delayed frame leaves request workers available for forms and assets. The default is zero producers. The combined count must fit Blood’s worker limit. The automatic request count leaves room for the specified producers. The sample needs room for at least three workers.

### Stream a body

Return `plasma.stream(source, media, status)` from the handler. The status defaults to 200. Set headers on the response as usual. Implement `WorkerApp.chunk(source, index, cancelled)` to return one of the following values.

| Result | Effect |
| --- | --- |
| `.More(bytes)` | Send 1 to 16,384 bytes. The next call advances the index, which starts at zero. |
| `.Done` | End the body cleanly. |
| `.Abort` | Close the connection without a final chunk. Empty or oversized chunks also abort. |

Plasma passes the source to your application unchanged. A byte stream keeps at most one producer job or completed chunk ahead of the HTTP writer. Blood manages socket buffering and backpressure. HTTP/1.1 uses chunked encoding and closes the connection. HTTP/1.0 uses the connection close to mark the end, so a reader cannot distinguish truncation from normal completion without its own integrity check. HEAD and bodyless statuses skip production.

### Send HTML in stages

1. Create `plasma.Frames.new()`. Append trusted HTML with `page.trusted(markup)` and escaped text with `page.text(value)`.
2. For content required before sending the page, call `page.blocking(src, result)` with a resolved `Result<str, str>`. A failure discards the shell and returns 500. A page with only blocking frames needs no producers.
3. Use `page.deferred(src, fallback_html)` for slower sections. Implement `WorkerApp.frame(src, cancelled)` to return the finished HTML. The first response contains the fallbacks. Templates follow in completion order. A failed or oversized result leaves its own fallback intact. Provide a useful link or native form there.
4. For a complete page, supply the opening HTML and body tags. After the fallbacks, include a classic external script from a GET route returning `req.frame_script()`. This lets clients negotiate gzip and revalidate the script. Omit `async` and `defer` so WebKit can apply templates while the document is still loading. Return `page.document()` to add metadata, close the body and HTML tags and emit the document flush marker. Use `page.fragment()` for a fragment without those closing tags.

Deferred and blocking frame sources are public labels. The browser fetches a [named frame](FRAMES.md) source on reload or lazy reveal. Treat the fallback and result as trusted markup, escape dynamic values with `plasma.escape_html` and keep secrets out of the labels. Reserve the frame comment markers, flush and template end markers, `rmx-data` and generated frame IDs for Plasma. The [browser helper](runtime/frame_script.blood) waits for a complete template before replacing a fallback.

### Nest frames

- Use `page.nested(src, fallback_html)` for a delayed parent. Implement `WorkerApp.frame_tree(src, mut page, cancelled)`. Write to the supplied builder and return `.Ok(())`. In Harbour, the wharf handler writes the wharf name and calls `page.deferred` for access information. The parent template goes out before the child job starts. Returning `.Err` discards the whole branch.
- Use `page.blocking_tree(src, build)` to include the parent in the initial shell. The callback takes a mutable child builder and returns `Result<(), str>`. Its deferred children can still arrive later. An error here fails the whole page before headers.
- Use `page.deferred_with(src, fallback)` to put children inside a temporary fallback. The callback writes to a mutable builder. The parent resolves through `WorkerApp.frame`. A child may finish first. Once the parent replaces the fallback, the browser discards any late update to that fallback.

### Navigate within a page

Give exactly one region a non-empty name such as `data-plasma-view="board"` and place the classic script after it. Use the same name on every participating page. Mark individual same-origin links and GET or POST forms with `data-plasma-nav`. Return a UTF-8 HTML document from `page.document()` on each route. Keep shared styles and scripts in the surrounding document and place the changing frames inside the named region.

With the [Navigation API helper](runtime/navigation.blood), the browser changes the URL, replaces the view and selected metadata when the shell arrives, then applies each template. Nodes outside the region keep their state. Inside it, matching keyed components can survive replacement. Use [named frames](FRAMES.md) for a smaller update. Harbour can change a fare while the timetable is still arriving. Back and Forward use GET and restore the complete board when the trip changes.

Unmarked links and forms, downloads and browsers without the required Navigation API use ordinary browser navigation. An incompatible document can fall back to a full page load for an uncommitted top-level GET. A failed write is never automatically resubmitted. A network error or server failure emits `plasma:error` and keeps the last committed content. The helper reads up to 256 KiB per replacement. It leaves shared head resources alone and does not run page scripts again.

### Hydrate a component

In [Harbour](tutorial/stream/main.blood.in), `plasma.component("TripNote", "draft", trip.to, markup)` wraps trusted HTML in a div with an escaped name, instance key and JSON props. Escape application data in the markup separately. Keep secrets out of props. Put `data-plasma-module="/board.js"` on the classic frame script. The initial script lists the trusted same-origin module URLs, separated by spaces. Serve them as JavaScript through `router.asset`. Incoming frame markup can select only an already declared export.

Export a synchronous function such as [TripNote](tutorial/stream/board.js). It receives `{ root, props, signal, state }`. Read live values from the server-rendered controls and attach listeners with `{ signal }`. The optional returned function runs with the initial props and again when they change. The signal aborts on disposal. A failed import leaves the original controls available and dispatches `plasma:error` on the window.

Within a replaced region, use one unique, stable name and key per component. Matching mounted instances keep their subtree, selection and state during navigation and deferred replacement. If the module is still loading or failed to load, the next view uses its own server markup. The component owns its descendants and updates them from props. Change the key when changing records or users. Duplicate identities, changed keys and changed names start fresh. Keep frame boundaries outside component roots. A full page load ends the instance.

### Limits and cancellation

The [producer queue](runtime/streams.blood) admits up to `max_in_flight` active streams separately from the request limit. At capacity a new stream receives 503 with a one-second retry hint. The initial shell is limited to 64 KiB, each source to 2,048 bytes and each deferred result including metadata to 16 KiB before wrapping. Eight frames share one response budget, including blocking frames and temporary fallbacks. Exceeding the budget while building the shell returns 500. A later branch that cannot fit leaves its fallback in place and starts no children. Check `cancelled()` before work and after waits. When the connection closes, Plasma discards late results and skips queued work for that request.

In-memory `router.fetch` exposes the shell and `response.is_streaming()` without starting any producers. Use HTTP to test the remaining chunks. The serial server and a concurrent server with zero producers reject streaming responses with 500.

## Run a standalone build

Inside the generated Cirrus directory, stop the development server and run

```sh
plasma test
plasma build
./bin/weather
```

Keep `data/`, `shared/` and `public/` alongside the executable’s working directory. Start the server from the project root. Run the small starter with `./bin/app`. For distribution, keep the accompanying [licence notices](NOTICES.md).

| Setting | Default | Behaviour |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Choose IPv4 or `localhost`. Binding to `0.0.0.0` shares the app on your network. |
| `PORT` | `8055` | `plasma dev --port 8056` overrides the environment. `0` asks the OS for a free port. |
| `WEATHER_DB` | `weather.sqlite` | Use one private file per process, outside public files. |
| `WEATHER_OFFLINE` | Saved forecasts | Only `0` opts in to live Open-Meteo requests. Cirrus caches live results for ten minutes and falls back to saved forecasts for a minute on failure. |

**Shared journal, no sign-in.** Use sample data. See the [weather data and attribution](data/README.md) and [Open-Meteo usage terms](https://open-meteo.com/en/terms) before enabling live requests.

## Agent-ready projects

Every `plasma new` project includes a short [AGENTS.md](tutorial/AGENTS.md.in) and three project-local Agent Skills. Read [plasma-start](.agents/skills/plasma-start/SKILL.md) to get going, [plasma-routes](.agents/skills/plasma-routes/SKILL.md) for handlers and forms, or [plasma-data](.agents/skills/plasma-data/SKILL.md) for HTTP, SQLite and S3.

Run `plasma skills list` or `plasma skills show plasma-start` anywhere. Inside an older project, `plasma skills install` adds missing guidance. It keeps an existing `AGENTS.md` and stops on a conflicting skill. These commands work from the bundled CLI without a package download or a global agent configuration change.

Try asking your agent to read `AGENTS.md`, add a GET route for `/health`, test successful and unsupported requests, build the server and verify the live URL.

## Inside Plasma

- [Runtime](runtime/routes.blood) matches methods and paths, builds links and serves registered files. The starters use `plasma.WorkerApp` for bounded concurrency. The serial `plasma.App` layer remains available. `Router.fetch` and [the HTTP server](runtime/transport.blood) use the same dispatcher.
- [Forms](runtime/forms.blood) decode URL-encoded fields and keep rejected values for redisplay. Group related routes, pair a GET page with its POST action and redirect to a named route after a save. [Middleware](runtime/middleware.blood) can share typed state within one request.
- [HTML](runtime/html.blood) escapes text and keeps trusted markup explicit. [Cirrus](cirrus/controller.blood) maps requests to [forecast](cirrus/forecast.blood) and [journal](cirrus/notes.blood) actions.
- [Choose a response](PREFERENCES.md) using `Accept`, `Accept-Language` or `Accept-Encoding` and merge `Vary` fields.
- [Check preconditions](CONDITIONS.md) before rendering a response or applying a change to an existing representation.
- [Dialogs](DIALOGS.md) manage focus, dismissal, scrolling and keyboard interaction in an inline panel.
- [Menus and popovers](MENUS.md) let a keyboard user choose a command or edit a form without leaving the page.
- [Select, combobox and autocomplete](CHOICES.md) connect accessible suggestions to a selected ID or free text.
- [Tooltips and toasts](TOASTS.md) explain a control and offer actions such as Undo. Try all seven controls in [Folio](FOLIO.md#shared-controls).
- [Standalone listboxes](LISTBOX.md) support keyboard navigation, prefix search and controlled selection.
- [Component views](VIEWS.md) render typed props in Blood and keep live controls, focus and selections when a keyed list changes order. Try the [reading list](examples/shelf/main.blood).
- [Browser controls](CONTROLS.md) add buttons, switches, tabs and accordions to an existing page. Load the optional module on the pages that use it.
- [Parallel loaders](LOADERS.md) combine independent reads with per-source deadlines and bounded caching. [Event channels](EVENTS.md) let browsers reconnect, replay missed updates and recover from gaps. [Optimistic actions](ACTIONS.md) update a control immediately and reconcile rejected or conflicting writes.
- [CLI](cli/main.blood) creates projects, watches Blood sources, runs tests and builds standalone applications. [Plasma ’88](site/README.md) is a separate site with a Blood renderer compiled to WebAssembly.

## Current limits

The default router handles origin-form paths and search constraints. The optional [URL patterns](URLS.md) also support origin components. A parameter stops at a raw dot or slash. See [route matching limits](ROUTING.md#validation-and-limits) before migrating existing patterns. The standard listener buffers requests with an 8 KiB default limit. [Parcel](UPLOADS.md) demonstrates a separate streaming limit for one multipart route. Streams require a producer pool, and cancellation is cooperative. Marked same-origin links and GET or POST forms can update the page or a named frame. Unmarked forms keep native navigation. [Component edits](HOT.md), changes to registered JavaScript dependencies and stylesheet edits can update in place. Template changes and server rebuilds can clear drafts. Use a fixed port during development.

Use the [comparison checks](CONTRIBUTING.md#compare-with-remix) to replay a specific workflow. The [default Folio workspace](tutorial/workspace/README.md) is shared with everyone who can reach it. Configure accounts, recovery and [access checks](FOLIO.md) before testing restricted workspaces.

## Licence

Plasma code and documentation are [MIT licensed](LICENSE). [Notices and credits](NOTICES.md) cover the Blood dependencies, data, fonts and project artwork.
