# Working on Plasma

Start with [Blood 0.0.28](README.md#get-started) and a native compiler and linker. Run the commands below from the checkout root. The application, framework, CLI and site builder are all Blood. The browser runs HTML, CSS, JavaScript and WebAssembly. Python and the locked Node packages are development tools.

Follow [the storage checklist](AGENTS.md#keep-the-workspace-clean). Use disposable data and keep test services on loopback.

### Moving to Blood 0.0.28

The framework, tutorial reader and optional database workspaces pin Blood 0.0.28. The CLI is the root [package](package.blood) with sources in `cli/`. It shares the compiler launcher and Airspace inventory with the development site through `plasma.build`. Fetch packages in both workspaces, then rebuild the CLI before generating an app. The runtime declares HTML, HTTP, TLS and Brotli directly. The client uses HTML through HTTP. A client-only consumer needs a lockfile resolved for its own workspace.

The earlier alpha.5 CLI and projects pin Blood 0.0.26. Review [the 0.0.27 changes](https://github.com/anomalyco/blood/releases/download/v0.0.27/UPGRADE.md) when moving from alpha.5. Keep the release inputs and older project databases intact. In a clean branch, follow [Blood’s migration guide](https://github.com/anomalyco/blood/releases/download/v0.0.28/UPGRADE.md) with the new compiler. Each grant for a Blood package needs `source: .Blood`. SQLite needs `.Random` both on the package and each dependency edge. A directly declared `tls` package uses its own `.Fs` permission. Remove its old transitive grant and keep the grant for `tls.io`.

Add `std.sys.Random` to the services of helpers that open, wipe or reset a [SQLite database](PACKAGES.md#work-with-sqlite). `std.sys.Host` already supplies it. Use `std.sys.Random.Fixed` in isolated tests. Ordinary queries on an existing connection keep their previous services.

For an existing app, generate a fresh starter in a separate directory with the same options. Compare the files, including `.agents/`, and merge your code into a working copy. If keeping your own dependencies, update the framework sources, toolchain pin and manifest grants first. Blood 0.0.28 refuses both package updates and rewrite previews when a grant lacks `source`.

With the new compiler active and packages cached, check the proposed changes, update the lock and preview the rewrite in that order.

```sh
blood pkg update --offline --dry-run
blood pkg update --offline
blood rewrite --to 0.0.28 --from 0.0.26
blood check --frozen
```

Omit `--offline` if you need to fetch packages. Review the lockfile and any rewrite notes. Port the service providers and test on a copy of your data.

After rebuilding, run `python3 -B tests/skills.py` before the full comparison. It installs the [packaged examples](.agents/skills/plasma-data/SKILL.md) in a new app and runs their tests. Include `.agents/skills/` when searching for code that needs new services. Many search tools skip hidden directories by default.

## Local checks

See [document editing](EDITING.md) for the JSON and autosave checks. After rebuilding the CLI, `python3 -B tests/draft_store.py` exercises the full write, conflict and recovery flow in a temporary SQLite project.

Run the smallest test that demonstrates the change. Include a failure case. For shared behaviour, compare the in-memory handler with a real HTTP request and check what a user sees in a generated app.

```sh
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood check
blood lint runtime/ client/ sqlite/ s3/ cirrus/ cli/ tools/build/ modules/ site/host/ site/effect/
blood test
(cd tutorial && blood check && blood lint reader/ && blood test)
blood run plasmac.main -- bundle
```

The tutorial reader has its own workspace and lockfile. In Blood 0.0.28, `blood check --frozen` combines `--locked` and `--offline`. It can populate the build cache. Use `--read-only-store` to require an existing accepted revision. After fetching packages once, use `blood pkg fetch --offline` in each workspace to verify the cached dependencies. Set `BLOOD_NO_VERDICT_CACHE=1` for an uncached test run.

The CLI embeds an explicit [file list](cli/project.blood). Add new starter files there and check the generated project. Rebuild `bin/plasma` after changing a template, package, tutorial or asset. Check both a new app and an in-place lesson upgrade.

The [CLI](package.blood) uses Blood’s pinned `watch` package. Its `walk` and `git.config` dependencies and native call permissions belong to the CLI. The [shared build helpers](tools/build/) keep the local website independent of the watcher. The [source provider](cli/stock.blood) separates the workspace grants and lock entries before embedding any starter. Check `tests/portable.py` and `tests/installed.py --workspace-lock --directory-host` after touching this boundary.

The CLI bundle and standalone Airspace builds use a temporary project. They pass `--frozen` and a sibling compiler store with `--db`. The parent owns both until the compiler group stops. Use the explicit argument for this private store. Blood 0.0.28 rejects an environment-only `BLOOD_DB` inside a checkout, even if the temporary project sits below it. The checks exercise both builds with `TMPDIR` inside an isolated checkout. `python -B tests/cli_workflow.py --only bundle` rebuilds `bin/plasma` and checks the stage has gone. Follow with `python -B tests/cli_workflow.py --only airspace` to exercise a successful installation, invalid inputs, interrupts and a user-supplied store. These commands leave active package and object caches in place. A forced kill or power loss can still leave a stage behind. Verify its exact origin and ownership before removing it.

Run `python -B tests/check_starters.py --only workspace` for Folio or omit `--only` to type-check every [portable variant](tests/portable.py) with frozen dependencies. This catches application code and tests that no longer compile against the runtime. A byte-for-byte copy can still contain a broken example. Run the relevant behaviour checks below as well.

The starter checks and the [comparison driver](tests/replay.py) use [private compiler workspaces](tests/fixture_cache.py). Keep `BLOOD_CACHE_DIR` outside any checkout. These checks reuse your package cache and share object files across each batch. Each generated project and its compiler workspace are removed when its check finishes, including after a failed check or a changed lockfile. An explicitly configured object cache stays in place.

The MIME comparison checks that the [portable table](runtime/mime_data.blood) matches the checkout's licensed catalogue. To refresh it after reviewing a catalogue change, run `python3 -B tools/mime_catalogue.py --write`, rebuild the CLI and run the MIME, compression and file comparisons.

## Integration tests

The [external package test](tests/installed.py) usually resolves the Blood tag from GitHub. With the locked dependencies already cached, run `python -B tests/installed.py --workspace-lock` to start both consumers with the workspace pins. Blood still resolves the new Plasma packages from a temporary local Git repository. Both consumers use frozen builds.

When writing a standalone test that builds disposable projects, use `with temporary_project('plasma example ') as root:` from [fixture_cache](tests/fixture_cache.py) in the script’s main block. Enter before starting threads and close every child before leaving the block. It isolates the compiler workspace for the script and restores the environment on exit. For a batch or concurrent test, pass the child environment from `workspace` explicitly. Reuse `BLOOD_PKG_CACHE` and `BLOOD_OBJ_CACHE` when configured.

For a Folio check, `with folio_project() as app:` from [workspace](tests/workspace.py) also covers builds started by a development server. Pass a disposable build to `folio_project(path)` to reuse its executable. Keep a separate temporary database for each scenario.

The test drivers use Python 3.12 or later, SQLite and POSIX process groups. Browser checks use Playwright. A tested combination is Python 3.14 and Playwright 1.66.0 on Apple silicon macOS.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'playwright==1.66.0'
python -m playwright install chromium firefox webkit
python -B tests/dev.py
python -B tests/dev_watch.py
python -B tests/cli_workflow.py
python -B tests/cli_typecheck.py
python -B tests/cli_test_scope.py
python -B tests/cli_test_watch.py
python -B tests/doctor.py
python -B tests/outbound.py
python -B tests/packages.py
python -B tests/installed.py
python -B tests/portable.py
python -B tests/check_starters.py
python -B tests/skills.py
python -B tests/workers.py
python -B tests/read_check.py
python -B tests/revisions.py
python -B tests/albums.py
python -B tests/docs.py
python -B tests/weather.py
```

These commands start temporary loopback servers and use disposable databases. Run without Python optimisation so assertions stay active. The development check covers successful and failed rebuilds and shutdown. The [watcher check](tests/dev_watch.py) pauses a completed compiler job to test a superseding edit. It exercises native notifications and polling including a same-size write with a restored modification time and a write through a second file name outside the project. It adds a nested dependency through a wildcard, verifies its HTTP output, recovers from a damaged manifest and drops the dependency again. The test records compiler calls to catch unnecessary package lookups during startup and source edits. Use `--mode native` or `--mode poll` for one path. The [test selection check](tests/cli_test_scope.py) compares a copied CLI with direct Blood selections in SQLite, Folio, Cirrus and Airspace projects. It checks the full workspace default, filter matches, JSON reports, release execution, a failed assertion and an empty selection. The [test watcher check](tests/cli_test_watch.py) exercises the copied CLI with native notifications and polling, same-length edits, ignored saves, a paused compiler, an empty selection, failed assertions, recovery and both termination signals. It also checks the offline member scan, its temporary store and the test list after adding and removing a package under a wildcard. The whole-workspace watcher uses `blood load --stage-only` with a private `--db` so it can inspect membership even with a previously checked compiler revision. The package and object caches stay in place. The [CLI workflow check](tests/cli_workflow.py) covers command help, a nested Harbour project, Airspace and a failed asset replacement. Select `--only help`, `--only project` or `--only airspace` for a focused run. Use `tests/dev.py --default-port` only when port 8055 is free. The package check generates three apps and executes the example in the [package guide](PACKAGES.md). The installed check fetches the three Plasma packages used by Cirrus from a temporary local Git repository and builds Cirrus as an external consumer. It also builds the bucket reader with the external S3 package and its runtime dependency. This checks the capability grants that Blood enforces across package boundaries. The portable check generates 27 variants with an empty PATH, checks both default projects and compares copied sources, licences, guides and assets against the checkout. Compare its inventory digest between platforms on the same revision. The skills check uses a copy of the compiled CLI, tests new and existing projects, and runs the documented route and data examples. The docs check runs five Blood examples from the framework guide. The weather check applies all seven lessons, compares their contents to fresh projects and runs the documented examples and journal checks. It needs Chromium.

To test a separate build on mobile and desktop in all three engines, use the same terminal.

```sh
export PATH="$PWD/bin:$PATH"
work=$(mktemp -d)
(cd "$work" && plasma new cirrus --weather && cd cirrus && blood pkg fetch && plasma build)
python -B tests/browser.py --app "$work/cirrus" --binary "$work/cirrus/bin/weather"
```

Use `--engine chromium` for a focused browser run. The [site checks](site/README.md#check-the-site) cover the intro and the static reader. The site build requires `wasm-ld`.

## Test Folio

Build the CLI and install the browser engines as above. Run these checks from the repository root. They use fresh SQLite files and temporary loopback servers.

```sh
node framework/parity/blood-merge.mjs tutorial/workspace/public/merge.js
node framework/parity/blood-transfers.mjs tutorial/workspace/public/transfers.js
python -B tests/workspace.py
python -B tests/workspace_changes.py
python -B tests/workspace_access.py
python -B tests/workspace_opening.py
python -B tests/viewer.py
python -B tests/folio_tutorial.py
```

Use `--suite native` for the HTTP and storage checks. Use `--engine chromium --suite editor` for focused editing. The other browser groups are `gestures`, `pages`, `blank`, `tables` and `sync`. The `blank` group starts without example data and checks two windows as the last page moves to Trash and back. The full run generates a project, checks and builds it, then verifies each flow on Chromium, Firefox and WebKit. Use `--app PATH` for an existing disposable build of that same source.

Use `python -B tests/workspace.py --suite controls` to replay the [shared controls](FOLIO.md#shared-controls) in a fresh workspace. The test holds the full-text reply until a keyboard user has chosen a title. It also checks the status after a reload, desktop focus, touch at 320 and 390 pixels, Undo and alerts inside an open dialog.

The [disconnect check](tests/workspace_cancellation.py) is part of the native suite. It holds an external SQLite writer while five pipelined edits lose their clients, then checks the stored data and the next event. A connected save must still succeed after the lock is released. For a direct run use `python -B tests/workspace_cancellation.py PATH` with the same disposable Folio build.

The [index replay check](tests/workspace_changes.py) covers concurrent writes, reconnects, server restarts and a change while a page opens. It measures decoded JSON from the index endpoints in a 750-page workspace. Use `--app PATH` to reuse a disposable build or `--pages 8 --engine chromium` for a small run.

The [first document checks](tests/workspace_opening.py) exercise HTML and HEAD responses, escaping, visibility, page size, membership and three browser engines. They count page requests and change a document while its editor starts.

For a focused run, use `python -B tests/workspace_access.py --only authority --only recovery --only notices`. Each selected group runs once with its own temporary files. You can also run `workspace_authority.py`, `workspace_recovery.py`, `workspace_notices.py`, `workspace_inventory.py` or `workspace_quota.py` directly from `tests/` for that group’s server checks. Add `--app PATH` to reuse a trusted disposable Folio build. Omit it to generate, check and build a new starter. Use `--only browser --engine chromium` on the main runner to check the UI in one engine. Without filters the main runner exercises every group and all three browsers.

The [access checks](tests/workspace_access.py) use temporary workspaces, membership files and signing keys. They exercise role changes, revocation, workspace binding and private editing. A two-server check replaces one roles file while both editors are open, then verifies read-only access in one workspace and refusal in the other. The [authority checks](tests/workspace_authority.py) need OpenSSL 3 to create temporary trust roots and use a loopback HTTPS proxy. They check distinct service keys, a stale reply, remote changes and rollback on a failed final check. The [notification checks](tests/workspace_notices.py) use another temporary receiver for acknowledgements, failed delivery and queue limits. The [reader checks](tests/viewer.py) use the same starter with JavaScript disabled, including sign-in and sign-out.

The [tutorial check](tests/folio_tutorial.py) applies the examples in the Folio book to a new project and exercises the progress report while another window edits the page. For the separate, browser-only demo, follow the [site checks](site/README.md#check-the-site).

The [asset tool](tools/workspace-assets/README.md) reproduces the tracked browser files. Keep the application’s asset list, the CLI inventory and licences in sync. The generated [Folio project](tutorial/workspace/README.md) requires no npm installation.

## Test the global flight explorer

Build the CLI first. These checks use the committed [replay](tutorial/airspace/data/README.md), temporary databases and a local replacement for the live provider. Leave public feeds out of automated tests.

```sh
export PATH="$PWD/bin:$PATH"
python -B tests/events.py
python -B tests/loaders.py
python -B tests/airspace_feed.py --browsers
python -B tests/airspace.py --screens
python -B tests/airspace_delivery.py
node --test framework/parity/airspace.test.mjs

flight=$(mktemp -d)
(cd "$flight" && plasma new sky --airspace && cd sky && blood pkg fetch && plasma build)
python -B tests/airspace.py --app "$flight/sky"
python -B tests/airspace_room.py "$flight/sky" --browsers
python -B tests/airspace_browser.py "$flight/sky"
python -B tests/airspace_tour.py "$flight/sky"
```

`--screens` opens every lesson in Chromium and checks the result against a fresh project. The standalone checks start with an empty PATH and no source files. The browser suite uses three engines for desktop and phone controls, repeated callsigns, incomplete downloads, recovery without WebGL and a rejected edit. It also holds the first three replay requests and checks cancellation, a hidden page and restoration with and without `beforeunload`. The real-time tour checks separate observers and a late join over a full minute. Add `--engine firefox` or `--engine webkit` to that last command to repeat it.

Use [the event guide](EVENTS.md), [loader guide](LOADERS.md) and [optimistic action guide](ACTIONS.md) for the corresponding framework checks. The action comparison below uses the locked development dependencies. The [preparation script](tools/prepare-airspace.py) is for rebuilding the observation files. A normal build does not download the source archive.

### Make a one-minute tour

Build the app first, then run the capture script from this directory with Playwright Chromium, WebGL and FFmpeg with libx264 available. The export drives the actual replay with a temporary database. It makes no requests to the live provider. Choose a new output file for each run.

```sh
python -B tools/render-airspace.py "$flight/sky/bin/airspace" world.mp4
python -B tools/render-airspace.py "$flight/sky/bin/airspace" phone.mp4 --portrait
python -B tools/render-airspace.py "$flight/sky/bin/airspace" still.jpg --frame 600
```

Each silent MP4 spans one UTC day in 1,800 frames at 30 fps. The landscape cut is 1920 × 1080 and the portrait cut is 1080 × 1920. The camera visits twelve regions. Each frame advances 48 seconds of the recording, independent of the time taken to render. Include the [data credits and licence](tutorial/airspace/data/README.md) with any shared copy.

## Check uploads on a server

With the CLI and Node dependencies ready, `python -B tests/uploads.py --http-only` and `python -B tests/upload_stream.py --http-only` compare the native handlers and exercise both HTTP body formats without installing Playwright. Use `python -B tests/upload_policy.py` for the authenticated path. For the full browser and retry flows, run both upload suites without `--http-only`.

## Check S3

Run `python -B tests/s3.py` with [a local MinIO executable](S3.md#reproduce-the-checks), the CLI from this source and the pinned development dependencies below. It creates two temporary buckets. Add `--tls` with OpenSSL 3 or later to repeat the comparison over loopback HTTPS. It also runs the [read-only key example](examples/bucket/main.blood) in an app with HTTP, SQLite and S3 together.

## Reuse local database images

The [PostgreSQL](tests/postgres.py) and [MySQL](tests/mysql.py) fixtures use the pinned images by default. To reuse a trusted local equivalent, set `PLASMA_POSTGRES_FIXTURE_IMAGE` or `PLASMA_MYSQL_FIXTURE_IMAGE` to its full local image ID from `docker image inspect --format '{{.Id}}' IMAGE`. Record the actual ID alongside the results. Only complete lowercase `sha256:` IDs are accepted. Docker still needs a local socket, runs with `--pull=never` and publishes only to loopback. The fixtures check the running PostgreSQL 18.7 or MySQL 8.4.x server before running comparisons. The version check cannot establish image provenance. Run `python -B tests/disposable_docker_test.py` to check selection and connector paths without Docker.

Run `python3 -B tests/database_pools.py` for both native pools or add `--driver mysql` or `--driver postgres`. These tests also need OpenSSL and a DNS hostname resolving exclusively to one IPv4 loopback address. They create a temporary CA and leaf certificate, bind only on loopback and close only sockets they own. The MySQL fixture mounts its temporary server certificate directory read-only.

## Check MySQL

Follow the [MySQL guide](MYSQL.md) for MariaDB Connector/C 3.4.3 or later. Install the development dependencies below and cache the [pinned MySQL 8.4 image](tests/mysql.py) in local Docker. Run `python -B tests/mysql.py` to compare the adapter with Remix and `python -B tests/mysql_app.py` to test the [notes API](examples/mysql/main.blood) with the current CLI. Both use disposable databases on loopback.

## Check PostgreSQL

Follow [the optional notebook guide](POSTGRES.md) to fetch the adapter's lockfile. Install the development dependencies below and have `postgres:18.7-alpine` available in local Docker. Run `python -B tests/postgres.py`. The fixture runs its own server on loopback with two independent databases, checks the stored results with `psql` and removes the container. The Node-only comparison uses `pg@8.23.1`. With the CLI built, run `python -B tests/postgres_app.py` to check [an HTTP starter](POSTGRES.md#run-a-generated-plasma-app) against a fresh database.

## Native release checks

The [manual build](.github/workflows/native.yml) runs on Linux x86_64, Linux ARM64 and Apple silicon. Each job exports a fresh Git archive, checks [compiler digests](tools/native-compilers.json), fetches locked packages, then runs [native tests](tools/native-build.py) and compares generated sources. It only stages short-lived build outputs. It has read-only repository access and cannot publish a release.

## Compare with Remix

Use [the register](COMPATIBILITY.md) to choose the exact public name or guide. The [replay command](tests/replay.py) prints the plan by default. It combines shared drivers and sends helper scripts through their parent consumer. For example, these commands list the remaining work, run two header comparisons together and list the tests for the forms guide.

```sh
python -B tests/replay.py --outstanding
python -B tests/replay.py remix/headers/cache-control remix/headers/accept --run
python -B tests/replay.py 09-forms-and-mutations.md
```

Use the Python environment with Playwright. Build the CLI and install the comparison dependencies first. With `--run`, the driver checks the pinned inventory, prints the CLI digest and runs each command in order. Keep the same executable for the full run. The driver checks the file identity, size and timestamps around each command and verifies the digest again at the end. If the CLI changes, restart the comparison after finishing the build. Each driver gets a temporary compiler cache under the configured Blood cache root. Keep that root outside any checkout. The generated projects use the system temporary directory, which can itself be in a checkout. The run shares compiled objects between drivers and reuses the configured package cache. A failed driver stops the run. The temporary directories are removed on exit, including on failure. Existing compiler workspaces are left alone.

When run individually, the [differential comparisons](tests/differential.py) use a disposable compiler store under Blood’s cache so the source can live under a checkout. Use `python -B tests/generated_cache.py` to check cleanup on success and after an interrupted comparison with `TMPDIR` under a Git directory. This uses the bundled CLI and cached dependencies. An existing `BLOOD_DB` belongs to the caller and is left alone. Use `require_source(app, module)` for files that must match the local checkout. The check names the stale or missing file and gives the command to refresh the embedded CLI before compiling the example.

Use `python -B tests/replay.py --all` to review the full plan before adding `--run`. This includes all three browsers, the installed package suites, the guide tools below, the [Cirrus comparison](tests/weather.py) and disposable database, session cache and S3 servers. Keep the frozen checks and starter checks separate. A passing run can confirm an intentional difference. Only `python -B tests/parity.py --installed --strict` checks whether all register entries are verified. Run `python -B tests/parity_test.py` and `python -B tests/replay_test.py` after changing the register or its selection rules.

For component updates, run `python -B tests/browser_replay.py --suite component`. This exercises both direct and asset-based transforms in all three engines. The temporary consumer loads the compiler from [the Blood adapters](modules/adapters/) and the hot runtime from the generated app. Keep both inputs local to that consumer when changing the [browser comparison](tests/browser_replay.py).

For the import map loader, run `python -B tests/browser_replay.py --suite maps --suite registration --suite preloads`. The driver fetches the generated modules from a Blood process and replays them in Chromium, Firefox and WebKit. The map suite includes [client entries loaded during navigation](tests/map_navigation.py). The single-map suite also checks Firefox's actual capability. The network tests create a disposable loopback server.

The [request handling guide](GUIDES.md#request-handling) needs local Bun, Deno and workerd executables. Set `BUN`, `DENO` and `WORKERD` for installations outside the search path. Select individual guides with `python -B tests/guide_workflows.py --chapter 01 --chapter 02`. Include [disposable database servers](#reuse-local-database-images) with `python -B tests/guide_workflows.py --chapter 08 --databases` for the complete data and validation chapter. Use `--chapter 09` for the [edit workflow](GUIDES.md#forms-and-mutations) in all three browsers or `--chapter 10` for the [authentication outline](GUIDES.md#authentication-and-sessions).

The [files and assets guide](GUIDES.md#files-and-assets) and [testing guide](GUIDES.md#testing) use extra development libraries. From the checkout root run `npm ci --prefix tests/guide-packages --include=dev --ignore-scripts` once or set `PLASMA_GUIDE_MODULES` to an existing matching installation. Run `python -B tests/guide_workflows.py --chapter 11 --s3` with the [local MinIO binary](#check-s3) to include the S3 example. Select `--chapter 12` for [errors and cancellation](GUIDES.md#errors-and-cancellation). Use `--chapter 13 --chapter 14` to include testing, Vite preview and [CLI tooling](GUIDES.md#cli-and-tooling). Select `--chapter 15` for [production mode](GUIDES.md#production). Run `python -B tests/guide_workflows.py --databases --s3` and `python -B tests/animation.py` for all fifteen chapters with the local prerequisites.

For a focused replay of the private compiler and launcher, use `PLASMA_ASSET_BROWSERS=1 python -B tests/module_packages.py --suite contracts --suite assets --suite asset-host --suite asset-watch --suite asset-maps --suite asset-workspace --suite asset-oracles --suite asset-importer --suite cli --suite cli-starter`. Use the configured browser interpreter. The [suite guide](MODULES.md#check-the-boundary) lists smaller selections.

Install Node 24 with npm for these optional comparisons. The full suite also needs Bun 1.4.3 or later. Set `BUN` to the executable if necessary. Keep the dependencies in [framework/parity](framework/parity/package.json). The reference imports Remix 3.5.0 and pins the matching UI package to 0.16.0. It uses the same saved forecasts and page templates as Cirrus. It has its own request handling, queries and data model.

```sh
npm ci --prefix framework/parity --include=dev --ignore-scripts
python -B tests/parity_test.py
python -B tests/replay_test.py
python -B tests/parity.py --installed
python -B tests/named_actions.py
python -B tests/actions.py
python -B tests/actions_live.py
python -B tests/chains.py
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
python -B tests/public_json.py
python -B tests/files.py
python -B tests/routing.py --all
python -B tests/routing.py --alloc
python -B tests/uploads.py
python -B tests/upload_stream.py
python -B tests/upload_policy.py
python -B tests/streams.py
python -B tests/frames.py
python -B tests/views.py
python -B tests/hot.py
python -B tests/hot_graph.py
python -B tests/sessions.py
python -B tests/auth.py --browsers
python -B tests/outbound.py --remix
python -B tests/packages.py --remix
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
python -B tests/weather.py --remix
blood build cirrus.main --release -o bin/weather
python -B tests/history_windows.py
python -B tests/journal.py
python -B tests/journal_reads.py
python -B tests/journal_mixed.py
```

The action comparison runs 24 requests through Remix 3.5.0 and a generated Plasma app over HTTP. It compares named routes, redirects, custom unmatched responses, repeated form fields, validation failures and the order of middleware calls. In the malformed `/%ZZ` case, both in-memory routers can use the default handler. Blood’s HTTP parser rejects the request with 400 before dispatch. The other 23 requests match. The package comparison exercises Fetch and the Remix SQLite adapter. The Cirrus comparison checks eleven requests, including invalid inputs. It compares JSON, the main element, the exact remaining HTML differences, static assets and journal behaviour. Pass `--reference PATH` to `tests/weather.py` to add a full-document comparison with an independently supplied native Cirrus executable.

The live action comparison checks conditional updates, conflicts and rejected form data against the pinned reference. Optimistic rollback and delivery order are also checked against the Plasma browser store. The chain comparison checks 21 requests in memory and over HTTP. The upload suite compares 42 form submissions, including one-byte chunks, and tests the script-free Parcel workflow. The streaming suite checks wire framing, cancellation, overload, deferred results and the Harbour browser example.

The [comparison notes](PARITY.md) describe the covered workflows and intentional differences. A passing example establishes only the paths it exercises. Record remaining differences when adding a comparison. Never import a development reference from the runtime, generated project or website.

For changes to the replay, rebuild the [source data](tutorial/airspace/data/README.md#rebuild-from-the-source-archive) into a temporary directory and compare every generated file. The Node checks validate all original observation bytes, IDs and five-minute counts, plus the 900 kB opening and 7.5 MB full-day track limits for this archive. Use `python -B tests/airspace_delivery.py --site site/out` after building the site. It exercises the worker, the page fallback and a corrupt, cacheable response followed by a fresh visit.

Update the [register](COMPATIBILITY.md) with the scope, evidence and any remaining difference. The strict audit reports the [import map difference](BROWSER.md#import-map-differences) and exits with a failure until every path and guide is verified.

## Before submitting

- Keep private data, local configuration, build products and dependency directories out of the patch.
- Use the saved weather inputs for tests. Keep the [attribution](data/README.md) with the data.
- Check the [notices](NOTICES.md) when adding dependencies or assets.
- Include the relevant test commands, results and any untested platforms in the change description.
