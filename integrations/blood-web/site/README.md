# Export a public Folio example

From the directory containing Plasma’s `workspace.blood` and `cli/`, use the optional Blood Web bridge with Blood 0.0.24 and `wasm-ld`. Choose an unused workspace path. The first command downloads the pinned Blood Web source and checks the archive. For an offline copy, replace `--download` with `--archive PATH`.

```sh
cd integrations/blood-web
python3 bridge.py init /tmp/plasma-static --download
python3 bridge.py build /tmp/plasma-static --origin https://studio.example
python3 tests/site.py /tmp/plasma-static
```

The origin sets canonical URLs, the sitemap and the reference in `robots.txt`. Use a normalised HTTP or HTTPS origin, with a lower-case host and no credentials, explicit default port, path, query or fragment. A single trailing slash is fine. The default is `https://plasma.example`. The build works locally and publishes nothing.

The bridge prepares a fresh `dist/` and refuses to replace an edited export. Serve that directory at the site root. Set the media type of `.wasm` to `application/wasm`. The static host needs no Blood process or package manager.

| Page | Content | Browser resources |
| --- | --- | --- |
| `/` | Tide Studio’s weekly notes in native disclosure elements | HTML, CSS and the studio mark |
| `/folio/` | Four public example projects rendered at build time | The same assets plus the Blood Web DOM and filter modules. The browser requests WebAssembly on the first change of status. |

Open **Projects**, choose **Done** to see Field guide, then choose **All** to restore the four rows. With a keyboard, Tab to the selected status and use the arrow keys to change it. Filtering is local to that page. The example has no server-side writes, account, database or live connection. The exporter reads an explicit asset list and creates the rows in `example_projects`. It ignores Folio settings and never copies a workspace or public folder.

The radio buttons work immediately. CSS uses `:has()` to show matching rows and their count in current browsers, even with JavaScript disabled. Blood Web’s `View.island_of` renders the table at build time. On the first change, [filters.js](filters.js) asks the Blood Web host to adopt the same nodes and applies the latest selection. The controls keep focus throughout. If either script is blocked or WebAssembly fails to load, the CSS filters keep working. The page uses external scripts and styles only. A strict content security policy needs to allow same-origin scripts, styles, images and fetches, with 'wasm-unsafe-eval' in `script-src` for WebAssembly.

## Reuse the build

[pages.blood](pages.blood) registers the example. [filters.blood](filters.blood) creates the controls and the corresponding style rules.

- `plasma_site.add_pages(mut site)` adds both pages and their named assets to a `web_build.Site`. You can register more documents and call `site.build()` once. See [the subpath test](pages_tests.blood).
- `plasma_site.status_css(props)` generates rules for a single table. Include these after the component and site styles. The selectors use numeric positions so changing the projects requires a rebuild.
- `plasma_site.status_table(mut view, wasm_url, move props)` renders the same `plasma_components.Props` in a `web.View<web.NoMsg>`. Use the module URL from `site.add_asset` and add the filter module as shown in `page`. Every row is public in both the document and the page state, including rows hidden by a filter. Only pass data approved for public access. Leave `links` false on a static host.

To rebuild directly from an edited, prepared workspace, use a fresh output directory. The native exporter accepts the origin, output directory and optional base path as positional arguments. It never removes stale files or replaces an occupied directory. A write error can leave a partial directory, so use the bridge for staged replacements.

```sh
cd /tmp/plasma-static
blood test site/pages_tests.blood --engine native
blood build plasma_components.root -o target/components.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
blood build plasma_site.main -o target/export-site
./target/export-site https://studio.example target/preview
```

`web_build` fingerprints the studio mark, then `rewrite_css_urls` updates its reference before the combined stylesheet receives its own fingerprint. Keep both licence notices and the complete `assets/` directory with the pages. The build also writes `sitemap.xml`, `robots.txt`, `_headers` and `build-manifest.json`. The manifest maps logical names to URLs and gives uncompressed HTML and runtime JavaScript bytes per page. The JavaScript count covers the DOM runtime alone. Measure the additional `filters.js` module and WebAssembly separately. Only the fingerprinted assets are suitable for immutable caching.

## Mount the sample under an existing site

From the prepared workspace, generate directly into the chosen subdirectory.

```sh
./target/export-site https://studio.example target/public/tide /tide
```

Serve `target/public` as the site root. The two pages live at `/tide/` and `/tide/folio/`. The third argument accepts slash-separated segments containing ASCII letters, digits, underscores or hyphens, with one leading slash and no trailing slash. `Site.for_subpath` prefixes navigation, assets, canonical links and the sitemap. It leaves the host’s `robots.txt`, `_headers` and build manifest alone.

From Plasma’s `integrations/blood-web` directory, run `python3 tests/browser.py --dist /tmp/plasma-static/target/public --base-path /tide` to check the mounted copy in Chromium, Firefox and WebKit. The tests exercise mouse and keyboard input, delayed scripts, blocked assets and invalid WebAssembly.
