# Plasma

A web framework written in [Blood](https://blood-lang.org/), with [Remix 3.5](https://docs.remix.run/) as its design reference. Define named routes, return HTML or JSON, and test the same request handler in memory or over HTTP.

> **Early pre-alpha.** Plasma and Blood are experimental. [Blood’s ownership checker has known gaps, and its cryptography and TLS are unaudited](https://github.com/anomalyco/blood/blob/v0.0.19/.github/SECURITY.md). Use disposable data and keep this out of production.

## Get started

Install [Blood 0.0.19](https://github.com/anomalyco/blood/releases/tag/v0.0.19) and a native compiler and linker. On Apple silicon, install the Xcode Command Line Tools. A first build needs Git and access to the pinned Blood packages. Start in the root of this checkout.

```sh
blood --version
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
plasma --help
```

This builds a native CLI and the illustrated guide. Use the same terminal for the commands below. The CLI embeds the starter files, so you can take `bin/plasma` to a matching machine. Generating projects and applying lessons work without the compiler. Development, tests and builds need Blood.

### Start a small app

```sh
cd "$(mktemp -d)"
plasma new hello
cd hello
plasma test
plasma dev
```

Open [the greeting](http://127.0.0.1:8055/hello/Sydney), edit `app/main.blood` and refresh. A failed rebuild leaves the last working server running. Press Ctrl+C to stop.

The default port is **8055**, because it spells **BOSS** if you squint. This concludes the technical justification.

The [framework guide](site/docs.md) includes runnable examples for routes, forms, middleware, HTTP and SQLite. [Working with agents](site/docs.md#working-with-agents) includes a first prompt.

### Build Cirrus

The [seven-lesson weather tutorial](tutorial/weather.md) starts with a single route and finishes with forecasts for 20 cities, comparisons, a 7,305-day Sydney archive and a SQLite journal. Follow it from lesson one or generate the finished app.

```sh
cd "$(mktemp -d)"
plasma new cirrus --weather
cd cirrus
plasma dev
```

Open [Cirrus](http://127.0.0.1:8055/) and its [illustrated guide](http://127.0.0.1:8055/tutorial). The same guide works offline at `public/tutorial.html`. For the step-by-step version, run `plasma new lessons --weather --lesson 1` in a new directory and use `plasma lesson 2` inside `lessons` to advance. The CLI checks for conflicting edits before writing. Keep your own changes under version control.

### Edit a record collection

[Sleeve](https://github.com/plasmaframework/album-editor) is a separate Plasma application. Its [tutorial](https://github.com/plasmaframework/album-editor/blob/main/TUTORIAL.md) takes you through named routes, form validation, conflicting edits and a new endpoint. The UI works with or without JavaScript.

### Add HTTP or SQLite

Choose the packages when you create an app. They work independently of the weather example.

| Command | Includes |
| --- | --- |
| `plasma new feed --client` | Buffered HTTPS requests, JSON decoding and a fake client |
| `plasma new journal --sqlite` | Bound queries, transactions and savepoints |
| `plasma new inventory --client --sqlite` | Both packages and their tests |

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

**Anyone who can reach Cirrus can read and edit the journal.** The demo has no sign-in. See the [weather data and attribution](data/README.md) and [Open-Meteo usage terms](https://open-meteo.com/en/terms) before enabling live requests.

## Agent-ready projects

Every `plasma new` project includes a short [AGENTS.md](tutorial/AGENTS.md.in) and three project-local Agent Skills. Read [plasma-start](.agents/skills/plasma-start/SKILL.md) to get going, [plasma-routes](.agents/skills/plasma-routes/SKILL.md) for handlers and forms, or [plasma-data](.agents/skills/plasma-data/SKILL.md) for HTTP and SQLite.

Run `plasma skills list` or `plasma skills show plasma-start` anywhere. Inside an older project, `plasma skills install` adds missing guidance. It keeps an existing `AGENTS.md` and stops on a conflicting skill. These commands work from the bundled CLI without a package download or a global agent configuration change.

Try asking your agent to read `AGENTS.md`, add a GET route for `/health`, test successful and unsupported requests, build the server and verify the live URL.

## Inside Plasma

- [Runtime](runtime/routes.blood) matches methods and paths, builds links and serves registered files. An application supplies a `plasma.App` layer. `Router.fetch` and [the HTTP server](runtime/transport.blood) use the same dispatcher.
- [Forms](runtime/forms.blood) decode URL-encoded fields and keep rejected values for redisplay. Group related routes, pair a GET page with its POST action and redirect to a named route after a save. [Middleware](runtime/middleware.blood) can share typed state within one request.
- [HTML](runtime/html.blood) escapes text and keeps trusted markup explicit. [Cirrus](cirrus/controller.blood) maps requests to [forecast](cirrus/forecast.blood) and [journal](cirrus/notes.blood) actions.
- [CLI](cli/main.blood) creates projects, watches Blood sources, runs tests and builds standalone applications. [Plasma ’88](site/README.md) is a separate site with a Blood renderer compiled to WebAssembly.

## Current limits

The router accepts literals, `:name` segments and a final `*rest`. Request and response bodies are buffered. The default request limit is 8 KiB. Live lookups and database work can delay other requests. Middleware runs synchronously inside matched handlers. Global interception, multipart uploads, streaming frames, cancellation, authentication, automatic browser refresh and asset compilation are still open.

The tested host is Apple silicon macOS. [Behavioural checks](CONTRIBUTING.md) cover the documented starter, package and Cirrus workflows. The broader Remix API remains a development target.

## Licence

Plasma code and documentation are [MIT licensed](LICENSE). [Notices and credits](NOTICES.md) cover the Blood dependencies, data, fonts and project artwork.
