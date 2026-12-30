# Optional Blood Web integration

Plasma can use [Blood Web at 328759da](https://github.com/anomalyco/blood-web/tree/328759dad33720f41270fd8295c7d2e09df8872e) for native HTML, interactive islands and static sites. [Walk through the tutorial](https://plasmaweb.dev/blood-web/) or [filter the public sample](https://plasmaweb.dev/tide/folio/). The normal Plasma workspace, package locks, CLI, starters and hosted Studio have no dependency on this add-on. Build the Plasma CLI from the same checkout as the bridge for the enhanced Folio example.

| Task | Implementation |
| --- | --- |
| Return a Blood Web view from a Plasma handler | [Native renderer](renderer/renderer.blood) |
| Hydrate server HTML on interaction or mount after selecting a view | [Static island](site/pages.blood) and [Folio adapter](folio/status.js) |
| Build HTML, CSS, images, JS and WASM together | [Static export](site/README.md) |
| Render a keyed table, status filters and counts in Blood | [Components and input contract](components/README.md) |
| Package public pages with an asset binding and explicit routes | [Cloudflare Worker](worker/README.md) |

This is a developer preview. Use disposable data. The native server, static export and Worker serve different purposes. The latter two use four fictional projects embedded in the site source. They never open a Folio database.

## Prepare a workspace

Start in the directory containing Plasma’s `cli/` and `workspace.blood`. Put Blood 0.0.26, a native toolchain, LLVM’s `wasm-ld`, Python 3.10+ and Git on PATH. On macOS, Homebrew's `lld` provides the WebAssembly linker. Choose new directories outside the source tree.

```sh
plasma="$PWD/bin/plasma"
cd integrations/blood-web
work="$HOME/plasma-web-example"
app="$HOME/folio-web-example"
python3 bridge.py init "$work" --download
```

Only `--download` requests Blood Web over the network. To use a saved [source archive](https://codeload.github.com/anomalyco/blood-web/tar.gz/328759dad33720f41270fd8295c7d2e09df8872e), replace it with `--archive /path/to/blood-web.tar.gz`. Both paths check SHA-256 `6ce44dd235414d466b9f2cd49f06e25914375c77d26f97bc51265be092c104d1` before reading any archive members. The project keeps the upstream MIT licence, the Plasma licence, the two upstream packages, the DOM and Worker hosts and editable example sources. Commit those inputs for an offline build. The revision file identifies the original source and does not attest to subsequent local edits.

## Try Folio with a real database

```sh
python3 bridge.py folio "$work" "$app" --plasma "$plasma"
(
  cd "$app"
  blood pkg fetch
  "$plasma" build
  HOST=127.0.0.1 PORT=8055 FOLIO_DB="$app/example.sqlite" ./bin/app
)
```

Open `/p/projects`, choose **Status**, then **In progress**. Open **Harbour identity**, edit **Owner**, reload and check the saved value. Use **Table** or **Board** to edit directly in the collection. The same Status view works in a linked database on `/p/home`. The first status property supplies the groups. The toolbar's sort and filter run first. **Export view as CSV** respects the additional status selection.

The [starter patch](folio/starter.patch) applies only to a newly generated `plasma new folio --workspace` inside a temporary directory. An existing destination or incompatible template stops generation. Keep your generated project when the add-on workspace is removed. It has its own local copies of the renderer, upstream web package, module, stylesheet and notices.

- The editor loads the adapter, DOM runtime, CSS and WASM on the first Status view, including a saved view. The island receives the current record IDs, titles and status strings. The module never receives credentials, editor documents or a database handle. Row links use normal Folio navigation and writes follow the existing editor path.
- Live updates redraw the view. The filter stays in memory through a redraw while its value exists. Leaving the view closes the instance. A module, stylesheet or compilation failure displays the editable table. The normal Table and Board views still work.
- The enhanced editor allows `'wasm-unsafe-eval'` for same-origin WebAssembly compilation. The reader at `/read/projects` keeps its no-script policy. It renders its column headings through [a native Blood Web view](folio/reader.blood). Private workspaces still require [the starter’s account settings](../../tutorial/workspace/README.md#private-workspace-on-the-native-server). The default sample permits anyone reaching the server to edit it.

## Return a native view in another Plasma app

Copy `$work/pkg/web` to `web/` and this integration's `renderer/` beside the app's `runtime/`. Keep the upstream licence. Add `"web"` and `"renderer"` to the app workspace members. In the handler package, add `Dep { name: "web", caps: [] }` and a dependency on `"plasma_web"` with the same capabilities as `"plasma"`. The [generated changes](folio/starter.patch) show both declarations.

```blood
fn greeting(name: str) -> plasma.Response {
    let v = web.View.new<web.NoMsg>()
    v.p { v => v.text(name) }
    plasma_web.html(web.Head { title: "Welcome" }, v)
}
```

Use `fragment(v)` for an existing template, `html(head, v, status)` for a whole response or `document(page, status)` for a customised `web.Document`. The document functions emit Plasma's final flush marker once. The caller registers any interactive assets on the router and chooses the policy for that page. Fragments do not inject scripts. Use text nodes for untrusted strings.

## Static build and Worker

```sh
python3 bridge.py build "$work" --origin https://studio.example --worker
```

Serve only `$work/dist/`. Omit `--worker` for a plain [static export](site/README.md). The bridge stages the export and checks the previous output against `target/dist.sha256` before replacing it. Move modified exports aside. The first page has no scripts. At `/folio/`, Blood Web renders all four rows at build time. Native radio controls and CSS filter them immediately, even with scripting disabled. On the first selection the browser can load the WASM module and adopt the existing rows. If a module fails, the same controls still filter the records. Select **All** to restore the table.

The [Worker adapter](worker/README.md) serves only the public routes and hashed assets. It returns 404 for private paths and 405 for writes. Building it never deploys it. Only the separate Cloudflare packaging check uses npm. Do not put a native workspace, private data or account configuration under the public directory.

## Focused checks

Run the following from this directory after the builds above. Browser scripts use a Python environment with Playwright and its Chromium, Firefox and WebKit binaries. The direct Worker check uses Node 24. See the Worker guide for the separate local Cloudflare package replay.

```sh
(cd "$work" && blood test components/status_tests.blood site/pages_tests.blood)
(cd "$app" && blood test renderer/renderer_tests.blood app/)
python3 tests/components.py "$work"
python3 tests/site.py "$work"
python3 tests/browser.py --dist "$work/dist"
python3 tests/folio.py "$app"
node tests/worker.mjs "$work"
```

Use `python3 tests/bridge.py /path/to/blood-web.tar.gz` to replay setup and failure cases, apply the extension to a new Folio project and check it with frozen dependencies. Build the CLI first and fetch its pinned packages as above. Pass `--plasma /path/to/plasma` to check another copy of the CLI. With a second, compiled, unmodified Folio starter, run `python3 tests/measure.py /path/to/stock "$app"` for a Chromium sample. It measures a switch from Board to four laid-out rows, asset body bytes and the JavaScript heap after garbage collection. The narrower Status view has two columns. The editable table has five. Use these figures for the example only.
