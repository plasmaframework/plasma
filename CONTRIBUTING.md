# Working on Plasma

Start with [Blood 0.0.24](README.md#get-started) and a native compiler and linker. Run the commands below from the checkout root. The application, framework, CLI and site builder are all Blood. The browser runs HTML, CSS, JavaScript and WebAssembly. Python and the locked Node packages are development tools.

### Moving to Blood 0.0.24

Both workspace locks point at [Blood 0.0.24](https://github.com/anomalyco/blood/releases/tag/v0.0.24). Fetch packages in both workspaces, then rebuild the CLI before generating an app. The runtime declares the HTML package directly. The client uses it through HTTP. A client-only consumer needs a lockfile resolved for its own workspace.

## Local checks

See [document editing](EDITING.md) for the JSON and autosave checks. After rebuilding the CLI, `python3 -B tests/draft_store.py` exercises the full write, conflict and recovery flow in a temporary SQLite project.

Run the smallest test that demonstrates the change. Include a failure case. For shared behaviour, compare the in-memory handler with a real HTTP request and check what a user sees in a generated app.

```sh
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood check
blood lint runtime/ client/ sqlite/ s3/ cirrus/ cli/ site/host/ site/effect/
blood test
(cd tutorial && blood check && blood lint reader/ && blood test)
blood run plasmac.main -- bundle
```

The tutorial reader has its own workspace and lockfile. In Blood 0.0.24, `blood check --frozen` combines `--locked` and `--offline`. It can populate the build cache. Use `--read-only-store` to require an existing accepted revision. After fetching packages once, use `blood pkg fetch --offline` in each workspace to verify the cached dependencies. Set `BLOOD_NO_VERDICT_CACHE=1` for an uncached test run.

The CLI embeds an explicit [file list](cli/project.blood). Add new starter files there and check the generated project. Rebuild `bin/plasma` after changing a template, package, tutorial or asset. Check both a new app and an in-place lesson upgrade.

Run `python -B tests/check_starters.py --only workspace` for Folio or omit `--only` to type-check every [portable variant](tests/portable.py) with frozen dependencies. This catches application code and tests that no longer compile against the runtime. A byte-for-byte copy can still contain a broken example. Run the relevant behaviour checks below as well.

## Integration tests

The [external package test](tests/installed.py) usually resolves the Blood tag from GitHub. With the locked dependencies already cached, run `python -B tests/installed.py --workspace-lock` to start both consumers with the workspace pins. Blood still resolves the new Plasma packages from a temporary local Git repository. Both consumers use frozen builds.

The test drivers use Python 3.12 or later, SQLite and POSIX process groups. Browser checks use Playwright. A tested combination is Python 3.14 and Playwright 1.66.0 on Apple silicon macOS.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'playwright==1.66.0'
python -m playwright install chromium firefox webkit
python -B tests/dev.py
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

These commands start temporary loopback servers and use disposable databases. Run without Python optimisation so assertions stay active. The development check covers successful and failed rebuilds and shutdown. Use `tests/dev.py --default-port` only when port 8055 is free. The package check generates three apps and executes the example in the [package guide](PACKAGES.md). The installed check fetches the three Plasma packages used by Cirrus from a temporary local Git repository and builds Cirrus as an external consumer. It also builds the bucket reader with the external S3 package and its runtime dependency. This checks the capability grants that Blood enforces across package boundaries. The portable check generates 27 variants with an empty PATH, checks both default projects and compares copied sources, licences, guides and assets against the checkout. Compare its inventory digest between platforms on the same revision. The skills check uses a copy of the compiled CLI, tests new and existing projects, and runs the documented route and data examples. The docs check runs five Blood examples from the framework guide. The weather check applies all seven lessons, compares their contents to fresh projects and runs the documented examples and journal checks. It needs Chromium.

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

The [access checks](tests/workspace_access.py) use temporary workspaces, membership files and signing keys. They exercise role changes, revocation, workspace binding and private editing. The [reader checks](tests/viewer.py) use the same starter with JavaScript disabled, including sign-in and sign-out.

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

`--screens` opens every lesson in Chromium and checks the result against a fresh project. The standalone checks start with an empty PATH and no source files. The browser suite uses three engines for desktop and phone controls, repeated callsigns, incomplete downloads, recovery without WebGL and a rejected edit. The real-time tour checks separate observers and a late join over a full minute. Add `--engine firefox` or `--engine webkit` to that last command to repeat it.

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

## Check MySQL

Follow the [MySQL guide](MYSQL.md) for MariaDB Connector/C 3.4.3 or later. Install the development dependencies below and cache the [pinned MySQL 8.4 image](tests/mysql.py) in local Docker. Run `python -B tests/mysql.py` to compare the adapter with Remix and `python -B tests/mysql_app.py` to test the [notes API](examples/mysql/main.blood) with the current CLI. Both use disposable databases on loopback.

## Check PostgreSQL

Follow [the optional notebook guide](POSTGRES.md) to fetch the adapter's lockfile. Install the development dependencies below and have `postgres:18.7-alpine` available in local Docker. Run `python -B tests/postgres.py`. The fixture runs its own server on loopback with two independent databases, checks the stored results with `psql` and removes the container. The Node-only comparison uses `pg@8.23.1`. With the CLI built, run `python -B tests/postgres_app.py` to check [an HTTP starter](POSTGRES.md#run-a-generated-plasma-app) against a fresh database.

## Compare with Remix

Install Node 24 with npm for these optional comparisons. Keep the dependencies in [framework/parity](framework/parity/package.json). The reference imports Remix 3.5.0 and pins the matching UI package to 0.16.0. It uses the same saved forecasts and page templates as Cirrus. It has its own request handling, queries and data model.

```sh
npm ci --prefix framework/parity --include=dev --ignore-scripts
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

## Before submitting

- Keep private data, local configuration, build products and dependency directories out of the patch.
- Use the saved weather inputs for tests. Keep the [attribution](data/README.md) with the data.
- Check the [notices](NOTICES.md) when adding dependencies or assets.
- Include the relevant test commands, results and any untested platforms in the change description.
