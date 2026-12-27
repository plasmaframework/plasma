# Serve a static export on Cloudflare Workers

This optional adapter serves the public Folio sample at `/` and `/folio/`.
It has no database, session, editor or write access. All rows in the exported
HTML are public, even when a browser filter hides them. Use a dedicated origin
and build from public sample data only.

## Build and check locally

Run from Plasma’s `integrations/blood-web` source directory with an initialised
workspace. Set `work` to its path. Choose the origin used in the site’s
canonical links and sitemap. The example domain is reserved for tests.

```sh
work=/path/to/workspace
python3 bridge.py build "$work" --worker --origin https://plasma.example
node tests/worker.mjs "$work"
```

Blood 0.0.24 compiles `worker/handler.wasm` separately from the browser island.
The Node 24 check loads that module and the pinned Blood Web host directly,
with a local stand-in for the static asset binding. It needs no npm install.

To verify the Cloudflare package, install the locked build tools **only inside
the generated Worker directory**. The first install needs the public npm
registry. The remaining steps run locally without Cloudflare credentials.

```sh
npm --prefix "$work/worker" ci --ignore-scripts --no-audit --no-fund
npm --prefix "$work/worker" run build
node tests/worker.mjs "$work" --preview
```

The preview check starts a temporary loopback `workerd`, compares the eleven
public files with the export, and checks cache validation, redirects,
missing files and rejected requests. For the Playwright checks, run
`npm --prefix "$work/worker" run preview` in one terminal and
`python3 tests/browser.py --url http://127.0.0.1:4173` in another.
Stop the preview with Ctrl+C.

## Route and cache policy

[Cloudflare’s configuration](cloudflare.config.ts) runs the Worker first on
every request. [Vite](vite.config.mjs) takes static files only from `../dist`.
Keep this directory dedicated to the generated export. The
[Cloudflare build](https://developers.cloudflare.com/cf/projects/) writes
the Worker bundle and the static assets separately under
`worker/.cloudflare/output/v1/`. The compatibility date matches the locked
`workerd` release. Review it when updating the build tools.

- [The entry point](index.mjs) rejects methods other than GET and HEAD with
  405 before Blood Web can buffer an upload.
- [The Blood handler](handler.blood) permits the two pages, the redirect from
  `/folio`, `/robots.txt`, `/sitemap.xml` and flat, hashed files under
  `/assets/`. Other paths return 404 before reaching the
  [ASSETS binding](https://developers.cloudflare.com/workers/static-assets/binding/).
  There is no fallback to the native server.
- Pages revalidate even with a query string. The generated `_headers` marks
  hashed files immutable. Errors use `no-store`. The page policy allows
  same-origin scripts and WebAssembly compilation for interactive filters.

For a different static project, update `public_page` and `public_asset` with
the exported paths, adjust the sample assertions in `tests/worker.mjs` and
repeat both builds. Keep `runWorkerFirst` enabled so unlisted files such as
`build-manifest.json` stay inaccessible. Choose a unique Worker name in
`cloudflare.config.ts` before any deployment. These steps only build and
test locally.
