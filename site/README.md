# Plasma ’88 — In Blood

The site introduces the Plasma web framework. The 30-second **Plasma — In Blood** intro follows a route through server-rendered HTML to a native build, with chrome lettering, red drops, flying windows and the original **Copper Spill** score.

## Play the intro

For Plasma v0.1.0-alpha.6, use [Blood 0.0.28](../README.md#get-started) with `wasm-ld` on your path. On macOS, `brew install lld` supplies the linker. Start in the checkout root.

```sh
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run showcase.main -- build
blood run showcase.main -- serve
```

Open the printed address. By default it’s [127.0.0.1 on port 8055](http://127.0.0.1:8055/). Choose **Play demo**. Sound starts off. Open-plan offices have suffered enough.

- Select **Sound** or press `m` in the player to toggle the music.
- Use the play button or space bar to pause and resume. Drag the timeline to seek. Press Escape to leave the player.
- The home screen has a separate motion control. A reduced-motion preference pauses the background on arrival.
- **Get started** opens the quick start. **Docs** opens the [framework guide](docs.md). [Folio](../tutorial/folio.md) and [Airspace](../tutorial/airspace.md) open from **Explore Plasma** and **Examples**. The check-in desk below the intro is an interactive browser example. Its guest list resets on reload.

Playback needs WebAssembly SIMD, a worker and offscreen canvas support. Use HTTP so the browser can load the worker and renderer. The tutorial apps and the CLI work without a WebAssembly linker.

## Try the Folio editor

Open `/studio/` to use the [Folio editor](../tutorial/workspace/public/) with the design studio sample. Click **Board**, move a project into review and open the card to write a note. Open a second tab in the same browser profile to follow edits. **Reset demo** asks before replacing that browser’s sample, including its history, images, comments, preferences and local drafts. Export anything you want to keep first.

The [static build](host/studio.blood) packages the same editor and sample data as `plasma new folio --workspace`. It substitutes a [browser adapter](web/studio.js) for the native HTTP client. Pages, previous versions and attachments use IndexedDB. Tabs exchange change notifications using BroadcastChannel. Preferences and pending drafts use local storage. Use sample data only. Browser storage can be cleared or unavailable. The demo limits attachments to 100 files totalling 16 MiB. A link such as `/studio/#/p/drift` identifies a page in the recipient’s own browser.

Use [the eight lessons](../tutorial/folio.md) at `/folio/` to add a checklist and progress report to the native app. The CLI and the Folio project ZIP include the same starter. Run that app on a trusted network to try SQLite, server events and collaboration between devices. Anyone with access can edit the shared workspace.

## Follow the Blood Web tutorial

Open `/blood-web/` for [five lessons](../tutorial/blood-web.md). The reader builds from Markdown with the rest of the site. The CLI continues to embed the three app guides. It needs no Blood Web source, WASM linker or Python bridge.

The live site links to a [separately built static example](../integrations/blood-web/site/README.md) under `/tide/`. The local showcase host serves the tutorial only. For the combined deployment, build the sample with a `/tide` base path and stage the generated pages and their hashed assets under `tide/` in a clean copy of the site. Keep both licences. Verify that `/tide/folio/` shows all four fictional records, that **Done** selects **Field guide** with scripting disabled and that **Notes** points to `/tide/`. Keep the native database and the add-on workspace outside the upload.

## Play the global replay

Open `/globe/#tour` to watch a UTC day in one minute. Reduced motion starts the tour paused. The site uses the same renderer and twelve two-hour track files as `plasma new sky --airspace`. Test a saved segment with `/globe/#flight/2026-12-25/UAL2112.127/52200000`. Each link opens independently, with the clock paused.

The static globe loads only local files. It has no live upstream, persistent recordings or shared controls. For the full app, use [the eight lessons](../tutorial/airspace.md). Keep the [data notes and ODbL](../tutorial/airspace/data/README.md) and imagery credits in the deployment.

## Serve a fixed build

After building the site, run `PLASMA_SITE_PRELOAD=1 blood run showcase.main -- serve` to prepare the HTML, scripts, style sheets, SVG and WebAssembly before listening. This trades some startup time and memory for faster repeated transfers. Two URLs for the same file can share one compressed copy. Restart the server after rebuilding. Large media and downloads still come from disk.

The [file limits](../FILES.md) apply to every prepared URL. If a file exceeds a limit or cannot be read, startup fails. Leave the variable unset for live files. This is the default.

## Run beside Cirrus

Start [Cirrus](../README.md#get-started) on its default port. In a second terminal at the checkout root, run

```sh
CIRRUS_PORT=8055 blood run showcase.main -- build
PORT=8054 blood run showcase.main -- serve
```

The site now listens on [port 8054](http://127.0.0.1:8054/). `CIRRUS_PORT` sets the **Cirrus** links at build time. They preserve the hostname you used to open the site. Omit it and rebuild to hide the links when there is no companion server. `PORT` sets the site’s own listening port at launch.

For a phone review on a trusted network, start both servers with `HOST=0.0.0.0` and open the computer’s LAN address on port `8054`. Use sample notes. The journal has no sign-in.

## Sharing links

Every page has its own address. Paste `/start/`, `/framework/`, `/examples/`, `/docs/forms-and-actions/`, `/folio/serve-a-progress-report/`, `/blood-web/render-a-heading/`, `/airspace/load-the-world-in-parallel/` or `/tutorial/fetch-forecasts/` after the hostname. The full guides at `/docs/`, `/folio/`, `/blood-web/`, `/airspace/` and `/tutorial/` also support links to headings. Each reading page works without JavaScript.

Shared links include [Open Graph](https://ogp.me/) metadata and an X large image card. The [site builder](host/preview.blood) renders each page’s title, description and canonical URL into the HTML. The [1200 × 630 preview](web/assets/og-image.png) uses the homepage artwork. Add a description when you add a public page. The offline tutorials and 404 page have no social card.

The check-in desk uses `/framework/?view=json` or `?view=http` for the selected pane. Its sample guest list is local to the page. To share a scene, pause the intro and copy the address, for example `/intro/?t=13&paused=1`.

## Agent-ready apps

The [agent guide](docs.md#working-with-agents) lives at `/docs/working-with-agents/`. The site serves `/llms.txt` and plain Markdown at `/skills/plasma-start/SKILL.md`, `/skills/plasma-routes/SKILL.md` and `/skills/plasma-data/SKILL.md`. These are the same app-development skills embedded in `bin/plasma`. Rebuild the site and CLI after editing a skill.

## How it works

The [site host](host/main.blood) builds the [reader](../tutorial/reader/main.blood) and compiles the [Blood renderer](effect/frame.blood) to `bin/effect.wasm`. It stages the site in `site/out/`, then serves only its listed assets through Plasma. The [framework guide and tutorials](web/reader.html) share [the page layout](web/section.html) with the rest of the site. The [site builder](host/pages.blood) gives each chapter a URL. The [CLI reader](../tutorial/reader/standalone.blood) embeds the same layout, styles, fonts, licences and controls in `bin/tutorial.html` for Cirrus, `bin/folio.html` for Folio and `bin/airspace.html` for Airspace. Each app serves its own file at `/tutorial`. Lesson links use local headings so the same file also works offline.

Keep the eight Folio lesson headings in [folio.md](../tutorial/folio.md) in order. Its five screenshots live in `tutorial/folio/screens/`. Keep the eight Airspace lesson headings in [airspace.md](../tutorial/airspace.md) in order. To include a screenshot, add a Markdown image on its own line with a blank line on either side, such as `![Flights crossing the Atlantic](airspace/screens/atlantic.jpg)`. Place the JPEG under `tutorial/airspace/screens/`. File names can contain lower-case letters, digits and hyphens. Add its name to the [site inventory](host/main.blood) and the image checks in [the browser test](../tests/landing.py). The [page builder](host/pages.blood) reserves 1,440 × 900 for desktop shots and 390 × 844 for the phone. Check the dimensions when replacing images. The downloaded books embed every screenshot. On the website, each chapter and the full guide share the same JPEG under `/assets/`. Short image URLs keep page measurements small and allow browsers to reuse the pictures. The build rejects a screenshot missing from the inventory. The hosted Airspace pages link to `/globe/`. Flight links in the native guide open at the application root. The static book adds the `/globe/` prefix.

Rebuild the site and CLI after changing the guide or its assets. When adding a chapter, update the slug list in `host/pages.blood`, the heading count in `tutorial/reader/main.blood` and the route checks in `tests/landing.py`. For each release, update the quick start, framework guide, Folio, Blood Web and Airspace guides, `llms.txt` and the public version constants in `tests/landing.py` together. The landing test checks the source tag, archive links and Blood version against the CLI.

The [worker](web/engine.js) combines the background with [the foreground animation](web/intro.js). The [player](web/page.js), typography, artwork and score are all local. See the [licences and credits](../NOTICES.md).

At startup the worker times a small sample of the background. If it consistently takes too long to draw, the worker reduces the background resolution for that session. It still draws the lettering, drops and flying windows at the player’s chosen size. Seeking back to a scene uses the same settings.

## Static hosting

For a standalone site, build with `CIRRUS_PORT` unset. Serve the contents of `site/out/` at the site root. The directory contains the player, its assets, the compiled renderer, the framework guide, the browser studio and all four tutorials. Stage the [Tide sample](#follow-the-blood-web-tutorial) separately for the live site. Serve each directory’s `index.html` at its own path. Leave missing routes as HTTP 404. Keep `notices.txt` and the bundled font licences in the upload. Use `application/wasm` for `.wasm` files. Serve `globe/data/tracks-*.gz` as `application/gzip` without setting `Content-Encoding`. The browser checks the compressed length and inflates the bytes itself. No application server or database is needed. The local companion links stay hidden.

Use a clean directory for deployments. The local Blood host serves only registered paths. A general static host may serve everything it finds in the upload.

### Cloudflare

The [Cloudflare configuration](cloudflare.config.ts) uses directory URLs and serves `404.html` with status 404 for unknown pages. After a standalone build, check the upload locally with [Cloudflare’s CLI](https://developers.cloudflare.com/cf/) from the checkout root.

```sh
cd site
stage=$(mktemp -d)
cp -R out/. "$stage/"
cp _headers "$stage/"
sample=$(mktemp -d)
python3 ../integrations/blood-web/bridge.py init "$sample/web" --download
python3 ../integrations/blood-web/bridge.py build "$sample/web" --origin https://plasmaweb.dev
(cd "$sample/web" && ./target/export-site https://plasmaweb.dev "$stage/tide" /tide)
python3 ../integrations/blood-web/tests/browser.py --dist "$stage" --base-path /tide
cf deploy "$stage" --dry-run
```

The dry run writes the static package to `site/.cloudflare/output/`. It leaves live traffic untouched. Use the same staged directory for the live deployment. Cloudflare reads [`_headers`](_headers) as configuration. Its `no-transform` directive keeps Cloudflare Web Analytics from injecting a third-party script into `/studio/`. The editor’s content security policy allows scripts from its own origin only.

After deployment, check for `no-transform` on `/studio/`, `/tide/` and `/tide/folio/` and a 404 response on `/_headers`. Run `python3 -B tests/studio.py --url https://plasmaweb.dev/` from the checkout root to check the hosted editor in all three browser engines. Check a direct visit to `/docs/working-with-agents/` and confirm that a missing chapter returns the error page. Keep the example databases and local binaries out of the upload.

## Check the site

With the [browser test dependencies](../CONTRIBUTING.md#integration-tests) installed, start at the repository root.

```sh
blood run showcase.main -- build
blood build showcase.main -o bin/showcase
python3 -B tests/files.py --site
python3 -B tests/docs.py
python3 -B tests/landing.py
python3 -B tests/landing.py --static
python3 -B tests/studio.py
```

Build the CLI as described in [the local checks](../CONTRIBUTING.md#local-checks) before running `tests/docs.py`. It runs the five guide examples in fresh projects. The [studio checks](../tests/studio.py) edit the seeded workspace using fresh browser profiles. They check the same menus, status changes, suggestions and notices as the native app, including touch interaction at 320 pixels. They also check a conflicting save, a rejected batch, cross-tab updates, storage isolation, reset and the absence of API traffic. The [browser test](../tests/landing.py) checks the staged assets, backdrop, drop positions, repeatable seeking, audio, focus, navigation and narrow screens in Chromium, Firefox and WebKit. It also exercises the fallback for slower devices. With `CIRRUS_PORT` unset at build time, `--static` checks that every file matches on a plain HTTP host and replays the browser tests there. The optional `--reference-wasm PATH` compares six scenes with a previous renderer that supports the original frame interface.
