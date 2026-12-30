# Typed browser packages

Use the [native catalogue](BROWSER.md) for relative imports over HTTP. If an app uses TypeScript, a bundler or package imports, generate the same modules and their declarations in a new directory. From the Blood workspace run the following command.

```sh
blood run modules.main -- ./bin/client-packages
```

The parent directory must exist. Choose a different destination for a later build. The exporter refuses existing destinations and creates two private, local packages. It reads declarations from `modules/types`, browser modules from `plasma.browser_source` and optional platform adapters from `modules/adapters`. It does not download or publish anything. Both packages carry the source licence and local alpha version. The CLI and both package manifests use version `0.1.0-alpha.6`.

Install both directories into your own client project using its local package manager. For a one-off offline test in an empty project, set `PACKAGES` to the absolute output directory and run the following from the project.

```sh
npm install --offline --ignore-scripts --install-links --no-audit --no-fund "$PACKAGES/plasma" "$PACKAGES/plasma-ui"
```

The [framework manifest](modules/plasma.json) covers components, routing, validation, HTTP fields, responses, lazy files, memory stores, renderers, assertions, import maps and update declarations. The [UI manifest](modules/plasma-ui.json) covers all 16 component paths. A standalone consumer of the direct DOM controllers can install just the UI package. For component mixins include the host runtime. Both packages resolve ES modules locally and keep implementation files private.

The [multipart and form helpers](PARTS.md) include a Node readable adapter for development consumers. The exporter copies that module from `modules/adapters`. It is absent from the browser directory and native starters. TypeScript consumers of this adapter must provide their own Node types.

## Run an HTTP comparison

The optional Node entry points are separate from the native application server. From a local consumer, import `serve` or `createRequestListener` from `plasma/node-fetch-server`. For a disposable test use `createTestServer(router.fetch)` from `plasma/node-fetch-server/test`, await the result and call its `close()` in a `finally` block. The test helper selects an ephemeral loopback port. The [listener tests](framework/parity/node-fetch-server.test.mjs) include shutdown with pending bodies, client addresses, local TLS, HTTP/2 and error callbacks.

Use `plasma/fetch-proxy` only with a fixed trusted target. Configure the public origin explicitly when rewriting cookies or forwarding authority. Use `plasma/middleware/static` with a dedicated public root. The [comparison](framework/parity/static-proxy-api.test.mjs) exercises header removal, cancellation, redirects, directory indexes and listings. `plasma/fs` and `plasma/file-storage/fs` support Node paths and file handles, including the paired data and metadata format. The native [upload store](FILES.md) keeps its own layout. Adapters live under `modules/adapters`. The exporter lists each permitted file. None is reachable from the native browser catalogue.

The installed `plasma/file-storage/s3` export supports reads, listings, metadata probes, writes, replacement and removal with a configured Fetch transport. Keep the bucket, origin and credentials on the server. Multipart writes keep at most two part requests active and cancel a pending read after a failed part. The [native store](S3.md) reads staged files sequentially and returns metadata from the write. Run `python -B tests/module_packages.py --suite s3` to exercise the installed adapter and a consumer that reads streamed archives.

## Use the Fetch middleware

The [installed comparison](framework/parity/blood-fetch-workflows.mjs) exercises 225 cases on both packages. Run `python -B tests/module_packages.py --suite gateway --suite sessions --suite network` to include the surrounding storage, proxy and socket tests. The installed modules operate on Fetch objects. Native handlers receive requests from the Blood HTTP parser. The choice matters at these boundaries.

| Operation | Installed Fetch behaviour | Native Blood behaviour |
| --- | --- | --- |
| Proxy | Fetch streams and redirect modes. `compatibility:'remix-3.5.0'` preserves forwarding metadata from a trusted proxy. With `xForwardedHeaders:true` it rebuilds authority fields while retaining extensions. Leave compatibility unset on untrusted requests. | Buffers one hop, drops credentials by default and requires explicit trusted forwarding. |
| Cookies and sessions | Interoperable cookie codecs, first matching cookie, storage callbacks and Fetch response fields. | Requires configured Host, strong keys, a unique cookie and a 4 KiB limit. Both APIs reject malformed configuration. |
| Cross-origin protection | Compares parsed authorities and Fetch path exemptions. | Validates serialised HTTP(S) origins, ambiguous paths and repeated fields at ingress. |
| CORS | Fetch default, origin resolvers, wildcard and preflight handling. | Closed by default. Rejects ambiguous fields and wildcard credentials. |
| Document policies | Base64 nonce, request inheritance and optional empty policy. | Supports both encodings, with hexadecimal by default. Use an explicit parent request. Empty policies stop rendering. |
| Form tokens | Session and resolver callbacks, including optional origin checks. | Requires the configured Host and checks the original method. Missing and malformed origins have stricter handling. |
| Form data | The final stream chunk can affect which error occurs first when the body is both oversized and truncated. | Returns 413 when the excess bytes are already known. |

Choose the native defaults when handling network traffic directly. Keep compatibility settings and trusted origins in application configuration.

For server-side JavaScript consumers, combine `plasma/cookie`, `plasma/middleware/session` and `plasma/middleware/csrf` in that order. Use a dedicated signed cookie, an explicit origin and a server-backed session store. The [signed request example](framework/parity/signed_session_example.mjs) exercises changes, expiry and invalid credentials. The remote session adapters take a client supplied by the application. Give each application its own key prefix.

Use `plasma/auth` for credential and authorisation flows and `plasma/middleware/auth` to apply schemes to a route. The [provider comparison](framework/parity/auth-package-api.test.mjs) supplies synthetic responses and checks discovery, initial requests, profile mapping, refresh and error propagation. It never contacts a real identity service. The [upload example](framework/parity/upload_example.mjs) checks access before consuming the body. A browser constructing a local Fetch request must expose `Request.body` for streaming multipart parsing. The Firefox comparison explicitly tests both settings of `dom.fetch.streaming_upload`.

For public responses use `plasma/response/compress` or the corresponding middleware. The [stream probes](framework/parity/response-compress-api.test.mjs) compare the first visible message, input cancellation, failures and the selected Node codec options. Keep authenticated content out of shared compression and caching. The [native middleware](FILES.md#compress-a-public-response) has its own options.

## Compare records and migrations

The [album example](framework/parity/table_example.mjs) defines a schema and reads related rows through `plasma/data-table` and `plasma/data-table/sqlite`. Use `plasma/data-table/operators` to build predicates and `plasma/data-table/sql-helpers` for driver-specific fragments. Keep values separate from statement text. The [binding tests](framework/parity/table-helpers-api.test.mjs) check ordered parameters and execute the result on SQLite. Supply `pg` and its TypeScript declarations for PostgreSQL or `mysql2` for MySQL. Both drivers load their peers on demand.

For a Node consumer use `loadMigrations` and `loadSeed` from `plasma/data-table/migrations/node` with trusted application files. The [programmatic commands](framework/parity/table-cli-api.test.mjs) call `runRemixDb` from `plasma/data-table/cli` on a caller-supplied database. The caller is responsible for confirming destructive commands. The native Blood [migration journal](MIGRATIONS.md) uses its own API and does not execute JavaScript.

## Compose a client route

1. Import `createRouter` and `createContextKey` from `plasma/router`. The [router example](framework/parity/router_example.mjs) mounts track handlers below an album. Call `router.fetch(new Request(url))` to dispatch locally. A request can be cancelled while middleware is still running.
2. Use `plasma/routes` to organise related actions. A name identifies an action. A mounted URL prefix determines its position. A [pattern consumer](framework/parity/pattern_example.mjs) composes paths, creates links, inspects captures and orders multiple matches. Full URL patterns can match protocol, hostname and port. Pass a base URL for a relative match.
3. For a client-rendered document, install `render()` from `plasma/spa` and call `run(router)`. A [Fetch renderer](framework/parity/render_example.mjs) can instead render HTML and child frames through `plasma/middleware/render`. Use `renderWith` to supply a renderer. The two middleware modules share the same renderer key.
4. Set `jsxImportSource` to `plasma/component` for JSX. The package root contains only the `RouterTypes` declaration. An application can augment its `context` entry. Production code should use the defaults. For migration tests, `routerDeclarations: 'remix-3.5.0'` restores the pinned declarations for numeric captures and mixed context keys. A route such as `/:1` is still invalid at runtime.

## Run a development supervisor

Use a trusted local project. The [native development command](HOT.md) stays independent of these adapters. The following opt-in packages are for JavaScript projects that need to evaluate application modules. The [manifest](modules/plasma.json) lists compatible peer versions.

- On Node 24, install `get-tsconfig` and `oxc-transform`. Run `node --import plasma/node-tsx ./app.tsx` to register the process-wide hook, or import `loadModule` from `plasma/node-tsx/load-module` for independent evaluations. Pass a specifier and the importing module URL. Each evaluation has its own dependency graph.
- Supply `typescript` and `source-map-js` for the component transforms. The [installed comparison](framework/parity/blood-installed-compilers.mjs) exercises `plasma/component-hmr/node` as a preload, `plasma/component-hmr/assets` as a browser loader and `plasma/component-hmr/bun-hmr` as a Bun transform. A failed evaluation must leave existing closures usable.
- For `plasma/node-hmr` supply `oxc-parser` and `source-map-js` alongside the package. For `plasma/bun-hmr` use Bun 1.4.3 or later with `typescript`, `magic-string` and `source-map-js`. Call `run(entry, options)`, await `runner.ready()` and always await `runner.close()` when finished. In the supervised child, import the matching `/runtime` entry and call `emitServerReady()` after the application is ready. The [installed channel comparison](framework/parity/package-hmr.mjs) shows how to register and release watched files.

Use `BUN` to select the Bun executable for the optional tests. The supervised Node process uses JavaScript source map composition. The isolated map comparison installs its two peers beside the copied loader, with neither visible to the test application.

## Test a JavaScript consumer

Use `plasma/test` to register cases and `runRemixTest` from `plasma/test/cli` to collect and run them. From a trusted project, a small launcher can pass `{ cwd: process.cwd(), pool: 'threads' }` and assign the awaited result to `process.exitCode`. For isolated processes choose `'forks'`. The [installed runner examples](framework/parity/package-runner.test.mjs) show setup, teardown, cancellation, filtering, test projects, coverage thresholds and JSON output.

Select the [optional peers](modules/plasma.json) for the features in use. Browser tests use Playwright and esbuild. Coverage conversion uses the Istanbul libraries and `v8-to-istanbul`. Keep output in disposable test projects. The [coverage comparison](framework/parity/coverage-browser.mjs) combines browser and server hits, then checks that a missed threshold fails the command. In native Blood projects, `plasma test` still runs the Blood suite.

## Compile browser assets

The private Node adapter `plasma/assets` uses the optional Oxc packages, Lightning CSS, get-tsconfig, picomatch, magic-string, source-map-js and the TypeScript ESLint scope manager. Use the peer versions in the [manifest](modules/plasma.json). For a project rooted at an absolute `rootDir`, call `createAssetServer({ rootDir, basePath: '/assets', allowFiles: ['app/client'], watch: false })`. Use `await server.getScriptEntry('app/client/main.ts')` for the link, import map and preloads. Give the server only browser-facing sources. Pass requests to `server.fetch(request)`, fall through on `null` and await `server.close()` during shutdown.

- Package access requires a separate grant. Declare any parent workspace, package mounts or linked store explicitly. Compilation checks the source graph before removing unused re-exports. A denied or malformed dependency still fails when it would disappear from the browser graph.
- Use `sourceMaps: 'external'` for local debugging. The [map comparison](framework/parity/blood-asset-maps.mjs) also checks inline and absent maps. Source maps can contain original source text. Keep private projects and their maps off public servers.
- With a development channel, pass `watch: true` and `hmr`. Changes propagate to every accepting importer. A branch without a handler requires a reload. Set `watch: false` before enabling fingerprints. When sharing a file transform cache across server instances, change `files.cacheKey` whenever the input set or transforms change.
- Set `hmr.moduleImporter` to `'plasma/multiple-import-maps-polyfill'` and include the importer in the original client graph when edits can introduce package names. A page retains earlier mappings even if their script elements have gone. A conflicting update reloads the document once and leaves the other names in the update uninstalled. With `compatibility: 'remix-3.5.0'`, failures identify an initial update or a recovery attempt in the console. The [live comparison](framework/parity/blood-asset-importer.mjs) covers a failed import, two retries and a later edit in all three browsers.
- [Compiler comparisons](framework/parity/blood-asset-oracles.mjs) include side effects, compiler helpers, package and TypeScript aliases, changes to unused files, cyclic graphs and syntax recovery. The default detector inspects the emitted module. For a project migration set `compatibility: 'remix-3.5.0'` to reproduce the pinned source prefilter and scope handling. This can emit an unbound reference in an optional call, after a loader rewrite or inside an unusual scope. The comparison checks all six cases under both settings. A successfully emitted module can still fail at runtime. Fix those references before using the module in an application.
- `getAssets()` waits for earlier transforms so the listing includes their output files. Independent reads can still run together. A failed read reports its own error and leaves subsequent listings usable. Closing the server rejects both running reads and waiting listings.
- The default source and transform limit is 32 MiB. `maxSourceBytes` accepts a positive integer up to the Node string limit. The migration profile uses that upper limit when the caller omits a bound. Set a project-specific limit for large sources. [Size checks](framework/parity/blood-asset-limits.mjs) cover compiled input, multibyte transforms, failure status and a file just over 32 MiB. Package mounts, links and dotted patterns still require explicit grants.

## Run the installed CLI

Use `runRemix(argv, { cwd })` from `plasma/cli` in an explicit Node launcher. It returns an exit code. Supply `jsonc-parser` for configuration, the compiler peers above for assets and the relevant database or test peers for those commands. For `new`, `routes` and `doctor`, set `PLASMA_BINARY` to the absolute path of your trusted Blood executable. The [native command](README.md#inspect-a-project) stays independent of the JavaScript launcher.

A Blood starter keeps its identity in `plasma.json`, application name in `APP_NAME` and compiler pin in `workspace.blood`. Select a separate settings file with `--config`. The launcher resolves the last strictness switch before invoking the native doctor. A forced creation may add missing files alongside unrelated content. [Existing files and symbolic links](framework/parity/blood-installed-cli.mjs) still block conflicting writes. Diagnostic repairs create the recognised missing route file and preserve the workspace. Only route inspection runs the app's route entry.

A caller inspecting trusted TypeScript routes can supply `project.loadRoutes(fileURL)` and, for diagnostics, `project.environment(manifestURL, range)`. The caller owns code execution. Repairs use Plasma package names. Database wipe and reset require explicit `--force`. Keep destructive comparisons on disposable databases.

## Create a TypeScript project

To use the private Node starter, install the exported `plasma` package locally and save this launcher as `tools.mjs` in its consumer.

```js
import { runRemix } from 'plasma/cli'

process.exitCode = await runRemix(process.argv.slice(2), {
  compatibility: 'remix-3.5.0'
})
```

```sh
node tools.mjs new field-notes --app-name "Field Notes"
cd field-notes
npm install --install-links
node plasma.mjs doctor --strict
node plasma.mjs routes --json
npm run typecheck
npm test
npm run hmr
```

Keep the private package available at its relative `file:` address. Installing with `--install-links` puts a copy inside the application beside its compiler peers. The package name, examples, text and styles belong to Plasma. Production serves fingerprinted assets with their import map. The generated commands also include `npm start` and `npm run dev`. The hot server runs a loopback proxy, an event stream and an application worker. Set `PORT`, `HMR_PORT` and `APP_PORT` to select their ports.

Only use this mode with projects you trust. Both route listing and project diagnostics can execute TypeScript in a fresh Node worker. The worker isolates module state between inspections and has the process's permissions. An installation warning blocks the route checks. Review the findings before running `doctor --fix`. The explicit `new --force` option can replace existing regular template files, preserves unrelated files and refuses symbolic link conflicts.

## Check the boundary

Browser dispatch and the [native Blood HTTP router](ROUTING.md) have separate implementations. A successful browser match cannot authorise a server request. Keep permissions, host checks and writes on the server. The optional browser modules do not add a JavaScript host to the executable. The hot-context declarations describe `import.meta.hot` when supplied by a development tool. They do not install a supervisor.

Use `python -B tests/module_packages.py` with the [comparison dependencies](CONTRIBUTING.md). Select `--suite contracts`, `--suite development`, `--suite routes`, `--suite render`, `--suite files`, `--suite tar`, `--suite http`, `--suite forms`, `--suite network`, `--suite gateway`, `--suite sessions`, `--suite tables`, `--suite loaders`, `--suite hmr`, `--suite edges`, `--suite bun`, `--suite bun-edges`, `--suite test`, `--suite runner`, `--suite coverage`, `--suite components`, `--suite assets`, `--suite asset-host`, `--suite asset-watch`, `--suite asset-workspace`, `--suite asset-maps`, `--suite asset-oracles`, `--suite asset-importer`, `--suite cli` or `--suite cli-starter` for focused work. The test builds the exporter, runs it with an empty executable search path, checks errors, installs private copies offline, tests both Node loaders and both TypeScript module modes, and exercises browser and stream behaviour. The reference packages are available only to the test inputs.

The [declaration checks](framework/parity/blood-module-contracts.mjs) load the installed packages and pinned reference in separate TypeScript programs. In NodeNext and Preserve mode they compare 1,230 exported type and value occurrences and 449 sets of literal options on exports and members. The 5,368 signature ranges cover calls and constructors on exports and their public members, including inherited members, repeated exports and finite rest tuples. Each comparison checks the arguments, generic arity and result of the same overload. It checks primitive types on both sides of a call, including the value a promise resolves to. Plasma overloads can accept extra arguments. The tests also compile successful and rejected calls to the router, table, HTTP, import map and mock APIs.

Narrow the `unknown` result of `await response.json()` before reading its fields on a `FastResponse`. For a typed query, pass the declared scalar key to `find` or supply every member of a composite key. For an `AnyQuery` with no known table, use a record of key fields. When supplying type arguments to `router.map`, the fourth argument describes middleware for individual controller actions. It has no effect on a single route.

The [UI manifest comparison](framework/parity/ui-manifest.test.mjs) runs against the UI package on its own and alongside the framework. It checks that `focusCandidates` stays private to the installed controllers and compares the other names with the [independent standalone script](framework/src/standalone-controls.js). Only this test reads that fixture. The installed packages use the Blood export in both layouts.

The [public member comparison](framework/parity/declaration-surface.test.mjs) checks optional members, primitive inputs and generic arities. Both implementations expose `handle.signal` and the test result’s `container` and `root` through getters. The pinned declarations allow assignment, which fails at runtime. Plasma marks them as read-only. The Plasma scheduler accepts omitted inputs, the staleness callback can be cleared with `null` and PostgreSQL requires explicit configuration. The comparison checks these differences individually. Matching these shapes alone cannot establish overload inference or runtime behaviour. Use the corresponding functional suite as well.

The [development session](framework/parity/blood-development-entry.mjs) runs the same application in two separate processes. It edits a TSX dependency, reopens it with a scoped loader, registers process-wide hooks and saves the rendered card. It checks that unsupervised Node and Bun imports fail both before and after registration. It then runs three test projects in sequence and verifies the working directory and rendered file after each success or failure.
