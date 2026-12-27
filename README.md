# Plasma

A web framework written in [Blood](https://blood-lang.org/), with [Remix 3.5](https://docs.remix.run/) as its design reference. Define named routes, return HTML or JSON, and test the same request handler in memory or over HTTP.

[Try Folio](https://plasmaweb.dev/studio/) · [Build Folio](https://plasmaweb.dev/folio/) · [Play the Airspace tour](https://plasmaweb.dev/globe/#tour) · [Airspace tutorial](https://plasmaweb.dev/airspace/) · [Get started](https://plasmaweb.dev/start/) · [Framework guide](https://plasmaweb.dev/docs/) · [Cirrus tutorial](https://plasmaweb.dev/tutorial/)

> **Developer alpha.** Plasma and Blood are experimental. [Blood’s ownership checker has known gaps, and its cryptography and TLS are unaudited](https://github.com/anomalyco/blood/blob/v0.0.24/.github/SECURITY.md). Use disposable data and keep this out of production.

**Plasma v0.1.0-alpha.4** adds [seven UI controls](FOLIO.md#shared-controls), [typed views](VIEWS.md), [streaming uploads](UPLOADS.md), [authentication](AUTH.md) and optional [PostgreSQL](POSTGRES.md), [MySQL](MYSQL.md) and [S3](S3.md) support. See [the comparison with Remix](PARITY.md) for tested behaviour and remaining differences.

The [optional Blood Web integration](integrations/blood-web/README.md) adds an interactive Status view to a new Folio app and exports a public sample for static hosting or Cloudflare Workers. [Try the filters](https://plasmaweb.dev/tide/folio/) or [follow the tutorial](https://plasmaweb.dev/blood-web/). The standard CLI and starters work without Blood Web.

For a record editor, [register a collection or singleton](ROUTING.md#register-a-collection-or-a-singleton), [filter the rows](PREDICATES.md) and [confirm a change](DIALOGS.md). If many clients edit the same journal, see how [Cirrus shares a commit](REVISION-WORKER.md) while checking each version.

## Get started

[Folio](#run-folio) brings a page editor, linked databases and a project board to the CLI. It combines [typed JSON actions](JSON-ACTIONS.md), [document revisions](REVISIONS.md) and [autosave with local recovery](EDITING.md) so several people can edit the same workspace.

Explore [route patterns and reverse links](ROUTING.md), [conditional file responses](FILES.md) and [named frames](FRAMES.md). Watch [Airspace](#fly-around-earth-in-a-minute) start the tour from its first two hours of observations while the rest of the day downloads.

Try `plasma new harbour --stream` to change a fare without losing a trip note. The [comparison with Remix 3.5](PARITY.md) records which requests and browser interactions we checked, including the differences.

To develop apps, install [Blood 0.0.24](https://github.com/anomalyco/blood/releases/tag/v0.0.24) and a native compiler and linker. On Apple silicon, install the Xcode Command Line Tools. On Debian 12 ARM64, install a C development environment, Clang 16 and LLD 16. Ensure `clang` is on PATH. A first build needs Git and access to the pinned Blood packages.

For Apple silicon or ARM64 Linux with glibc, [download Plasma v0.1.0-alpha.4](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.4) and `SHA256SUMS`. The archives are unsigned. Compare the archive digest with its entry in `SHA256SUMS` using `shasum -a 256` on macOS or `sha256sum` on Linux. Extract it into an empty directory and add that directory to `PATH`. Keep the licences with the executable. Check that `plasma --version` prints `0.1.0-alpha.4`, then [start a small app](#start-a-small-app).

### Build from source

To build the CLI yourself, start in a new directory.

```sh
blood --version
git clone --branch v0.1.0-alpha.4 https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
plasma --version
```

Expect `0.1.0-alpha.4`. This builds a native CLI and three illustrated tutorials. Use the same terminal for the commands below. The CLI embeds the starter files, so you can take `bin/plasma` to a matching machine. Generating projects and applying lessons work without the compiler. Development, tests and builds need Blood.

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

### Run Folio

[Open the browser demo](https://plasmaweb.dev/studio/) and try moving a project from **In progress** to **In review**. The demo saves to this browser. To share changes across devices, run the native app on a trusted network.

[![Folio with the Tide Studio projects grouped by status](tutorial/folio/screens/studio.jpg)](https://plasmaweb.dev/studio/)

[Build a launch checklist and progress report](https://plasmaweb.dev/folio/) in eight lessons. Start from the CLI below or [download the Folio project](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.4/folio-project.zip) and extract it with `unzip folio-project.zip -d folio` in place of `plasma new`.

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

For live snapshots, recordings and shared controls, generate the app below. You can also [download the finished project](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.4/airspace-project.zip) and run `unzip airspace-project.zip -d sky` in place of `plasma new`.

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

The router handles origin-form paths and search constraints. A parameter stops at a raw dot or slash. See [route matching limits](ROUTING.md#validation-and-limits) before migrating existing patterns. The standard listener buffers requests with an 8 KiB default limit. [Parcel](UPLOADS.md) demonstrates a separate streaming limit for one multipart route. Streams require a producer pool, and cancellation is cooperative. Marked same-origin links and GET or POST forms can update the page or a named frame. Unmarked forms keep native navigation. [Component edits](HOT.md), changes to registered JavaScript dependencies and stylesheet edits can update in place. Template changes and server rebuilds can clear drafts. Use a fixed port during development.

The [behavioural checks](CONTRIBUTING.md) cover specific starter, package and Cirrus workflows. The broader Remix API remains a development target.

## Licence

Plasma code and documentation are [MIT licensed](LICENSE). [Notices and credits](NOTICES.md) cover the Blood dependencies, data, fonts and project artwork.
