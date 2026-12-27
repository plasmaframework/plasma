# Route patterns and links

One declaration chooses an action, binds the path parameters and generates links. The same matcher handles `Router.fetch`, `serve` and `serve_concurrent`. Route names are application strings. The runtime has no JavaScript dependencies.

With `serve_concurrent`, check `cancelled()` before expensive work and again after waiting for a lock. Each connection has its own atomic request ID. A delayed close from an earlier request cannot cancel its successor, even over keep-alive. Cancellation is cooperative. If a write has already committed, a disconnect does not undo it.

## A flight page with optional dates and formats

Register a route when building the application's router. A variable ends at a raw slash, a raw dot or the end of the path. Put the separator inside parentheses if it belongs to the optional part.

```blood
let routes = plasma.Router.new()
routes.add("GET", "/flights(/:day)/:code(.:format)?mode=map&layer=air&layer=labels", "flight")
let params = [plasma.Param { name: "code", value: "QF.1/2" },
              plasma.Param { name: "format", value: "json" }]
let search: Vec<plasma.Param> = [
    plasma.Param { name: "q", value: "North Sea" },
    plasma.Param { name: "layer", value: "air" },
]
let target = routes.href("flight", params, search) ?? ""
```

This produces `/flights/QF%2E1%2F2.json?q=North+Sea&layer=air&mode=map&layer=labels`. The handler sees `req.route == "flight"`, `req.param("code") == .Some("QF.1/2")` and `req.param("format") == .Some("json")`. The missing day gives `req.param("day") == .None`. A browser can use the URL directly or keep it as a bookmark.

The third argument to `href` is optional. It accepts ordered search pairs, including repeated keys. Plasma keeps those pairs, then adds missing requirements in declaration order. For a redirect after a write, use `routes.redirect("flight", params, 303, search)`. An unknown name, a missing required value or an unsafe destination returns `.None` from `href` and a 500 response without a `Location` header from `redirect`.

## Declare the shape of the URL

| Pattern | Examples | Behaviour |
| --- | --- | --- |
| `/items(/:id)` | `/items`, `/items/42` | Omit the slash and identifier together. |
| `/docs/(:lang/)api/:topic` | `/docs/api/search`, `/docs/fr/api/search` | A missing language leaves the surrounding path intact. |
| `/packages(/v:major(.:minor))/:name` | `/packages/plasma`, `/packages/v1.2/plasma` | Nested optional values depend on their enclosing group. |
| `/assets/:key.:ext` | `/assets/map%2Ev2.svg` | The key is `map.v2` and the extension is `svg`. |
| `/page/(print)` | `/page/`, `/page/print` | A literal optional group is included when generating a link. |
| `/tiles/*path` | `/tiles/`, `/tiles/3/2/5.png` | A terminal wildcard accepts an empty tail and spans path segments. |
| `/search?q&kind=jet&kind=plane` | `/search?kind=plane&q=&kind=jet` | Require the key `q` and both distinct `kind` values, in any order. |

Capture names start with an ASCII letter, `_` or `$`. Later characters may also be digits. Use `\\:` in a Blood string to write a literal colon in a declaration, as in `"/time/12\\:30"`. A bare terminal `*` matches without a named parameter. To generate that link supply a parameter named `*`.

Raw dots separate variables. A route written as `/files/:id.json` now binds `id` and requires the `.json` suffix. For an identifier containing a dot or slash, pass its original value to `href`. It quotes each separator exactly once. A wildcard preserves dots and slashes. Matching is case sensitive, preserves trailing slashes and decodes UTF-8 path data strictly. Search values use form encoding, where `+` means a space. Invalid search escapes follow `URLSearchParams` decoding. Empty search values in a declaration require the key to be present with any value. Extra keys and repeated occurrences are allowed.

`Router.group` adds a path and name prefix. A child `/` addresses the group's own page. `Router.form` registers GET and POST actions ending in `.index` and `.action`. A form can use the same patterns and optional parts as a standalone route.

## Which route wins

Plasma checks candidates that accept the request method. A GET literal cannot hide a matching POST parameter. At the first differing position in the matched path, literal text beats a variable and a variable beats a wildcard. A path tie favours more required key and value pairs, followed by more key-only requirements. For HEAD, an equally specific HEAD or ANY action beats a GET fallback. Remaining ties use registration order. Name lookup uses the first registration for that name.

A method mismatch returns 405 with an `Allow` header formed from matching paths and search requirements. GET implies HEAD. A complete miss falls through to an exact registered asset and then the configured default handler or 404.

## Validation and limits

Call `routes.validate()` during setup. Both servers check it before listening. A declaration must start with a single slash. Empty or unmatched groups, repeated capture names, ambiguous adjacent groups such as `/a(/:one)(/:two)`, variables without legal delimiters, non-terminal wildcards, invalid path escapes and fragments fail registration. Host, port and protocol patterns are outside this API. The server receives origin-form targets and does not infer a trusted origin from request headers. Links stay local, and standalone dot segments are rejected.

An omitted group removes exactly the characters inside its parentheses. Write `/docs/(:lang/)api` or `/docs(/:lang)/api` to get `/docs/api` when the language is absent. Writing `/docs/(:lang)/api` leaves two separators. This preserves the path consumed by the matcher.

The compiler allows 65,536 UTF-8 bytes per declaration and 16 MiB across a router. Plasma returns 414 for more than 65,536 combined path and query bytes in memory. A dispatch that exceeds the one-million-unit matching budget returns 400. The HTTP parser can reject requests earlier.

The concurrent Blood worker validates path segments before dispatch. Malformed percent escapes and segments ending in a dot or space can return 400 even where an in-memory lookup misses. Encoded slashes need an explicit variable segment. Blood rejects empty or dot-terminated subsegments and encoded slashes in wildcard tails. The worker registers up to 256 branch choices per declaration for encoded slashes, with up to 16 capture slots including a trailing wildcard. Other paths still use the regular worker. The path matcher itself does not expand optional groups when registering routes.

## Look up the first value

`req.query("tag")` returns the first matching value. For `?tag=&tag=second` the result is `.Some("")`. A missing name gives `.None`. Both names and values follow form decoding, so `+` means a space and `%2B` means a literal plus. A lookup scans the input in order and skips unrelated values without decoding them.

The [request comparison](framework/parity/blood-query.mjs) exercises 450 lookups, including repeated names, empty fields, UTF-8 and malformed escapes. It compares the in-memory request with the pinned Remix request context. HTTP framing can refuse a malformed request before a handler sees it.

## Reject invalid public reads early

For an inexpensive check on a public endpoint, implement `WorkerApp.read_check(route)`. Return `.None` for each action that uses ordinary dispatch. For an eligible action, return a pure function taking a `plasma.Request`. It can return `.Some(message)` to send a non-cacheable JSON error with status 400, or `.None` to continue on a worker. Keep both functions deterministic and free of I/O, locks, authorisation checks and side effects. Keep the same validation inside the normal handler. [Cirrus](cirrus/notes.blood) shares the date check between both paths.

`serve_concurrent` resolves eligible actions when it starts. Checks apply to literal GET routes and their implicit HEAD fallbacks. Requests need an empty body, a target of at most 2,048 bytes and a header block of at most 4,096 bytes. Empty messages and messages longer than 256 bytes fall through. The worker pool’s admission limit still applies. Explicit HEAD, search-constrained paths, mixed dynamic routers, development servers and middleware use regular dispatch.

For a POST or DELETE on the same public path, you can [reserve another worker for short edits](REVISION-WORKER.md). The method must have its own accepted decoder. Frame requests and larger edits keep their ordinary route.

[The generated project test](tests/read_check.py) covers two endpoints while the worker is busy, including a 503 when its queue fills. It also checks cancellation, connection reuse, method precedence and middleware refusal.

## Verify the behaviour

Use the pinned development dependencies in `framework/parity` and the [local build steps](CONTRIBUTING.md#local-checks). Rebuild the CLI whenever the runtime changes.

```sh
blood test -k route -k HEAD -k groups -k redirects
blood run plasmac.main -- bundle
python -B tests/routing.py
python -B tests/routing.py --alloc
python -B tests/read_check.py
python -B tests/revisions.py
```

The first Python command generates an app, compares links and in-memory responses with the locked Remix 3.5.0 implementation, then replays requests against a concurrent loopback server. It checks Blood's stricter HTTP path rules separately. The allocation check uses the release profiler on 1, 32, 256 and 1,024 routes. Each table receives 40 successful requests alternating between the first and last routes, 40 misses and 40 method mismatches.

The dispatcher indexes exact paths and common literal prefixes. It tracks candidate captures as byte ranges and only creates request parameters for the winning action. The query check compares the same input setup with zero and 40 pairs of lookups. It checks that a short result and a missing key add no heap allocations with 0, 16 or 256 extra fields. A larger returned value or a decoded name may need an allocation. The route check counts allocations at the binding step. It excludes registration, request cloning, response construction and 405 headers. It measures neither total request allocations nor latency.
