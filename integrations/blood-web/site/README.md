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
| `/folio/` | Four public example projects rendered at build time | The same assets plus Blood Web’s DOM module. Pointer entry can prefetch the filter module. The first click or keyboard activation starts WebAssembly and applies the filter. |

Open **Projects**, choose **Done** to see Field guide, then choose **All** to restore the four rows. Filtering is local to that page. The example has no server-side writes, account, database or live connection. The exporter reads an explicit asset list and creates the rows in `example_projects`. It ignores Folio settings and never copies a workspace or public folder.

Blood Web’s `View.island_of` calls the component’s `init` and `draw` functions for HTML. The browser runs them again and adopts the existing nodes. With scripting disabled, the stylesheet hides the filters in browsers that support the `scripting` media query. If JavaScript is enabled but a module fails to load, the table remains readable and the visible filter buttons have no effect. Strict CSP mode omits the inline early-click queue, so clicks before the DOM module loads need repeating.

## Reuse the build

In the prepared workspace, [pages.blood](pages.blood) exposes two helpers.

- `plasma_site.add_pages(mut site)` adds both pages and their named assets to a `web_build.Site`. You can register more documents and call `site.build()` once. Use `web_build.Site.for_subpath("out/sample", "/sample")` to put the pages under an existing host. It omits root-only files. See [the subpath test](pages_tests.blood).
- `plasma_site.status_table(mut view, wasm_url, props)` embeds a single interactive table in a `web.View<web.NoMsg>`. Use a trusted module URL from `site.add_asset`, include the shared component stylesheet and pass `plasma_components.Props`. Every supplied row appears in the public page state even when a filter hides it. Only pass data approved for public access. Leave `links` false on a static host.

To rebuild directly from an edited, prepared workspace, use a fresh output directory. The native exporter accepts the origin and output directory as positional arguments. It never removes stale files or replaces an occupied directory. A write error can leave a partial directory, so use the bridge for staged replacements.

```sh
cd /tmp/plasma-static
blood test site/pages_tests.blood --engine native
blood build plasma_components.root -o target/components.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
blood build plasma_site.main -o target/export-site
./target/export-site https://studio.example target/preview
```

`web_build` fingerprints the studio mark, then `rewrite_css_urls` updates its reference before the combined stylesheet receives its own fingerprint. Keep both licence notices and the complete `assets/` directory with the pages. The build also writes `sitemap.xml`, `robots.txt`, `_headers` and `build-manifest.json`. The manifest maps logical names to URLs and gives uncompressed HTML and runtime JavaScript bytes per page. It excludes WebAssembly from the JavaScript count. Only the fingerprinted assets are suitable for immutable caching.
