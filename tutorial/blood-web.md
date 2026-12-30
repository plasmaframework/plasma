# Add a Status view to Folio

Which projects are ready for review? [Open Tide Studio’s project list](https://plasmaweb.dev/tide/folio/) and select **In review**. You should see **Cove packaging**. Try **Done** to find **Field guide**, then **All** to bring back the four projects.

In five lessons you’ll add this view to a fresh Folio editor, save an edit in SQLite and change the HTML that Plasma sends to readers. Then you’ll build a public version from fictional records and change one of its filters by editing the data.

Blood Web is optional. The standard Folio starter and the [browser studio](https://plasmaweb.dev/studio/) keep their usual Table and Board views. You’ll use a separate project for this tutorial.

> **Developer alpha.** Plasma and Blood Web are experimental. Blood is pre-alpha. Do not use in production. Anyone who can reach the default Folio server can read and edit the sample. Keep it on this computer and use disposable data.

## Prepare the workspace

Use a new directory and one terminal for all five lessons. Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), Git, a native C toolchain, Python 3.10 or later and LLVM’s `wasm-ld`. On macOS, Homebrew’s `lld` package includes that linker. Check that your shell can find it.

```sh
blood --version
python3 --version
wasm-ld --version
```

Build the CLI from [Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6). This gives the integration script a matching copy of the Folio starter.

```sh
git clone --branch v0.1.0-alpha.6 https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
plasma="$PWD/bin/plasma"
"$plasma" --version
```

Expect `0.1.0-alpha.6` and check for `Blood 0.0.28` in `plasma --help`. Reserve two unused paths alongside the checkout. The first holds the shared component and the public sample. The second will hold your editable Folio app.

```sh
parent=$(dirname "$PWD")
work="$parent/tide-web"
app="$parent/folio-web"
cd integrations/blood-web
python3 bridge.py init "$work" --download
cat "$work/BLOOD-WEB"
```

The [bridge](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/bridge.py) checks the archive digest before extracting files. The printed revision should start with [328759da](https://github.com/anomalyco/blood-web/tree/328759dad33720f41270fd8295c7d2e09df8872e). If you already have that [source archive](https://codeload.github.com/anomalyco/blood-web/tar.gz/328759dad33720f41270fd8295c7d2e09df8872e), replace `--download` with `--archive /path/to/blood-web.tar.gz`.

Keep the terminal in `integrations/blood-web`. The commands below use parentheses to change directories temporarily.

## Add Status to Folio

Generate the app at the unused path you chose. The bridge runs `plasma new folio --workspace`, applies the [starter changes](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/folio/starter.patch) and copies in the compiled WebAssembly module. If the destination already exists, choose another path. You can keep your existing projects intact.

```sh
python3 bridge.py folio "$work" "$app" --plasma "$plasma"
(
  cd "$app" &&
  blood pkg fetch &&
  "$plasma" build &&
  HOST=127.0.0.1 PORT=8055 FOLIO_DB=example.sqlite ./bin/app
)
```

Open Projects at `http://127.0.0.1:8055/p/projects`. Choose **Status**, then **In progress**. Open **Harbour identity** and change **Owner** from **Maya Chen** to **Zoë Lee**. Wait for the save, reload the page and check the new owner. Return to **Projects** and choose **Table**. The same owner appears there.

The Status table is an **island**, a part of the page with its own interactive state. The [Folio adapter](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/folio/status.js) loads the component when you open Status. It passes the visible records’ IDs, titles and status values after the toolbar applies its sort and filter. Selecting a status narrows that list. Opening a row takes you back to the ordinary editor, which handles the save.

To check the fallback, switch to Table. Use the browser’s network tools to block `components.wasm`, reload and choose Status again. **Status unavailable** appears with the editable table. Remove the block and reload before continuing.

Open the read-only Projects page at `http://127.0.0.1:8055/read/projects`. Find **Name** above the project titles. Leave this tab open and press Ctrl+C in the terminal to stop Folio.

## Render a heading

Open `app/reader.blood` inside `$app`. The [reader view](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/folio/reader.blood) creates the table headings on the server. Find `reader_heading(mut row, "Name")` inside `reader_columns` and replace that line with this call.

```blood
reader_heading(mut row, "Project & brief")
```

The helper passes the label to `cell.text(label)`. Blood Web escapes the ampersand for HTML. The call to `plasma_web.fragment(headers)` gives Folio just the table head to place inside the existing page. Run the [renderer tests](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/renderer/renderer_tests.blood), rebuild and reopen the same database.

```sh
(
  cd "$app" &&
  blood test renderer/renderer_tests.blood &&
  "$plasma" build &&
  HOST=127.0.0.1 PORT=8055 FOLIO_DB=example.sqlite ./bin/app
)
```

Refresh the reader at `http://127.0.0.1:8055/read/projects`. You should see **Project & brief**. In the page source, look for `Project &amp; brief`. Disable scripting and reload. The heading still appears because the native handler already rendered it. The separate editor keeps its original headings.

Press Ctrl+C. The next two lessons work entirely in `$work`. Your Folio database stays in `$app`.

## Export the projects

[Tide’s weekly notes](https://plasmaweb.dev/tide/) and its project list are public pages. The [site source](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/site/pages.blood) defines all four rows in `example_projects`. Every record reaches the browser, including rows hidden by a filter. Use only fictional data.

Build the pages and serve just the exported directory. The reserved example domain sets the canonical links and sitemap. The server runs locally.

```sh
python3 bridge.py build "$work" --origin https://studio.example
python3 -m http.server 8056 --bind 127.0.0.1 --directory "$work/dist"
```

Open Tide Studio at `http://127.0.0.1:8056/`. Expand a note, then follow **Projects**. Select **In review**. You should see **Cove packaging**. Try the same steps with scripting disabled. The notes use native HTML disclosures and the project filters still work.

Re-enable scripting and reload. On the first filter change, Blood Web can enhance the table with WebAssembly. The initial HTML already has the records. This differs from the native editor, where opening Status creates a new table from live records.

Stop the server with Ctrl+C. Open `$work/dist/build-manifest.json` to find the asset URLs and check which page needs JavaScript. Keep the generated files together. Edit the sources in `$work/site` because the bridge refuses to replace an export you’ve modified by hand.

### Optional Worker check

With Node 24 installed, you can also test the [Cloudflare Worker](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/worker/README.md) locally. Run this check before changing the sample records.

```sh
python3 bridge.py build "$work" --origin https://studio.example --worker
node tests/worker.mjs "$work"
```

The check exercises the public pages and assets, a missing route and a rejected write. The Worker has no editor or database access. These commands deploy nothing.

## Change a project

The studio has finished the first pass on Harbour identity. Move it into review in the public sample. In `$work/site/pages.blood`, find the row with `id: "harbour"` inside `example_projects`. Change only its status so the row reads as follows.

```blood
plasma_components.Row {
    id: "harbour",
    title: "Harbour identity",
    status: "In review",
},
```

Keep the ID stable. The [table component](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/components/status.blood) uses the ID to recognise a row when a filter changes. It counts the distinct status values in order of first appearance. Predict which filter will disappear, then rebuild.

```sh
(
  cd "$work" &&
  blood test components/status_tests.blood site/pages_tests.blood
)
python3 bridge.py build "$work" --origin https://studio.example
python3 -m http.server 8056 --bind 127.0.0.1 --directory "$work/dist"
```

Refresh your local project list at `http://127.0.0.1:8056/folio/`. **In review** now shows **Harbour identity** and **Cove packaging**. **In progress** has disappeared because no project uses it. Select **All** and check that four projects remain. Disable scripting once more and repeat the check.

Stop the server with Ctrl+C. To compare your changes, [open the original sample](https://plasmaweb.dev/tide/folio/) or restart your native Folio app. Only the local export changed. The saved owner and the new reader heading belong to your native app.

For another exercise, add a fifth fictional row with a unique ID and an empty status. Check that **No status** appears. The [component guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/integrations/blood-web/components/README.md) lists the input limits and explains how to reuse the view.
