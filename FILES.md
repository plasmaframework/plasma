# Serving files

To select a media type, language or coding for an application response, see [request preferences](PREFERENCES.md). The built-in file handler uses the compression policy below.

For an in-memory snapshot or a combination of file slices, [serve a lazy file](LAZY-FILES.md#serve-a-file).

For a dynamic resource with a known entity tag, check [conditional requests](CONDITIONS.md) before rendering.

Register one URL for each file you want to serve. The file names below are relative to the app's working directory. Keep the paths and their parent directories under your control. Never interpolate a URL, capture or form value into a file name.

```blood
let policy = plasma.FileOptions { cache_control: "private, max-age=120" }
router.asset("/photo.jpg", "media/photo.jpg", "image/jpeg", policy)
router.asset("/large.css", "media/large.css", "text/css; charset=utf-8", policy)
```

Omit the fourth argument for `no-store`. Use `no-cache` when a browser can store a copy and must check for changes before reuse. Only choose a lifetime when a stale copy is acceptable for that long. Development forces `no-store` and bypasses file validators and compression so edited pages can receive live updates. Dynamic handlers default to `no-store` and retain explicit policies outside development.

## Choose a media type

Use a filename or an extension to look up its MIME type. `detect_content_type` also adds the default character set where appropriate. Unknown extensions return `.None`.

```blood
let types = plasma.MimeTypes.new()
let media = types.detect_content_type("small.css") ?? "application/octet-stream"
```

For just the type, use `types.detect("image.png")`. Call `types.content_type(mime)` or `types.is_compressible(media)` for a known type. These are metadata lookups. They never read a file or validate its contents.

Call `types.define(plasma.MimeDefinition { extensions: ["report.csv"], mime_type: "text/csv" })` for a local override. The optional `charset` and `compressible` fields affect lookups for that MIME type. A full path takes precedence over a filename, followed by the longest compound extension. Other registries retain their own settings. Pass the chosen content type to the file handler explicitly.

## Prepare a small public asset at startup

Use `router.preload("/site.css", "public/site.css", "text/css", policy)` in place of `router.asset` when an asset stays fixed for the life of the process. The server reads the file before binding and prepares gzip once if the policy allows it. Restart the server to pick up edits. Keep using `asset` for files that can change while serving. Development reads from disk in both cases.

A prepared file must fit the smaller of 256 KiB and `max_bytes`. The combined plain and compressed payloads may occupy up to 8 MiB per prepared router. Two addresses with the same file path string, media type and file options can share one snapshot. Each address still counts towards the full byte limit. Distinct spellings of a path are separate sources. Missing files, symlinks, directories, size violations and changes detected during a read fail startup. For `Router.fetch` call `router.prepare_assets()` after registration and check its result. A failed refresh leaves the last successful set intact. Without preparation, in-memory requests read from disk.

`serve_concurrent` can deliver prepared GET and HEAD responses without waiting for a worker. This requires a literal router, a simple path without a competing action or default handler, and both a file and a request body limit of at most 64 KiB. Other deliveries use ordinary dispatch. Middleware, conditional headers, ranges, gzip and HEAD observers still follow the normal response rules.

## From a named handler

Give the handler access to `std.sys.Fs` and pass the request through so Plasma can evaluate conditions and select the right bytes.

```blood
fn archive(req: plasma.Request) -> plasma.Response needs { std.sys.Fs } {
    let options = plasma.FileOptions { cache_control: "no-cache", max_bytes: 4_194_304 }
    plasma.file_response(req, "media/data.gz", "application/gzip", options)
}
```

Files must be regular files up to 16 MiB. The final path component cannot be a symbolic link. Set `max_bytes` to reduce the limit. Plasma opens the path once, checks the descriptor and reads only the requested extent. Missing, unreadable and oversized files return 404. Only GET and HEAD are allowed.

## What a client receives

- Disk responses carry a weak ETag derived from size and modification time, plus Last-Modified. Conditional requests support If-Match, If-Unmodified-Since, If-None-Match and If-Modified-Since in that order. A matching If-None-Match returns 304 without a body. A failed If-Match returns 412. ETags take precedence over the corresponding dates.
- Binary files such as JPEG, WebP, WOFF and gzip archives support one satisfiable byte range. A request for `Range: bytes=0-31` on a 1,536-byte photo returns 206 and `Content-Range: bytes 0-31/1536`. An out-of-bounds request or multiple satisfiable ranges return 416 with `bytes */1536`. Malformed byte ranges return 400. Unknown units, HEAD and valid ranges on an empty file receive the full response status. By default If-Range falls back to a full response. File tags are weak and two representations can share a modification second. If the publisher guarantees a unique Last-Modified second for each version across restarts, set `strong_last_modified: true` on that asset to allow an exact date match. A different second, an empty field or a weak tag still sends the whole file.
- Text, JSON, JavaScript, XML, SVG and other recognised compressible types negotiate gzip at 1,024 bytes or more. Identity and gzip share a weak ETag and `Vary: Accept-Encoding`. If the client refuses both representations, Plasma returns 406. Set `gzip: false` or use `Cache-Control: no-transform` to disable compression. Set `ranges: .Some(true)` to allow ranges on a text file and disable compression. Use `ranges: .Some(false)` to turn ranges off. A `.gz` file served as `application/gzip` retains its exact bytes without an extra content coding.
- For generic downloads, `application/octet-stream` defaults to byte ranges. Use `FileOptions { ranges: .Some(false) }` to negotiate compression instead. A type ending in `+text`, `+json` or `+xml` negotiates by default, as do types such as `application/toml` and `image/x-icon`. A file such as `font/woff2` or an unknown type defaults to byte ranges. Disabling ranges for an unknown type serves the original bytes.
- The standalone Airspace build embeds a content fingerprint, sizes and a separate payload for every catalogue entry. It omits Last-Modified so builds do not depend on a source timestamp. HEAD, conditional hits and refused ranges use only the index. A ranged read of an uncompressed entry decodes only the intersecting base64 groups. Gzip-capable clients can receive the stored compressed text directly. Disk HEAD requests for negotiated gzip need compression to determine the exact length. Exit hooks that inspect a representation and development instrumentation also require its body.

## Built-in scripts

Serve `req.frame_script()`, `req.actions_script()`, `req.drafts_script()`, [`req.controls_script()`](CONTROLS.md) and [`req.dialogs_script()`](DIALOGS.md) on separate GET routes. They use the same compression and validation rules for public modules and send `Cache-Control: no-cache` outside development. Use the corresponding module functions, such as `plasma.frame_script()`, for plain source. A shared playback room or action snapshot still sends `no-store`.

## Compress a public response

Choose a public route whose body can safely share a compression context. For example, register a route called `catalogue` and add the middleware to its chain before calling `plasma.serve`.

```blood
let chain = plasma.Chain.new()
let options = plasma.Compression { known_length: true }
chain.add(.CompressPublic(plasma.CompressionPolicy { options }), "catalogue")
```

The default filter accepts compressible media types. A policy may supply a `filter` function that receives the media type without parameters and a `configure` function that adjusts the options for a particular response. Set `encodings` to a list of `.Brotli`, `.Gzip` and `.Deflate` in the desired order. An empty list disables the operation. A handler can call `res.compress(req, options)` directly to bypass the media filter. It consumes the response and returns a result. Use Brotli quality 0–11 or a deflate or gzip level of 0–9.

The default threshold is 1,024 bytes. It applies when `known_length` is set. This models a declared Content-Length using the actual buffer size. Otherwise a short response is eligible too. Negotiation adds Accept-Encoding to Vary even when identity wins. Coding weakens strong entity tags and disables byte ranges. Plasma sends a matching GET and HEAD length for buffered representations. Refusing every available representation produces a 406. Existing encodings, byte ranges, status 206, no-transform and development responses bypass the encoder.

A public [producer](README.md#stream-a-body) can compress an unknown length. HEAD sends metadata without scheduling the producer. For HTML and live events, the default `flush: .Automatic` exposes each chunk as it arrives. Other media buffer up to 16 KiB. Select `.Sync` to flush every write, `.Full` to discard history as well, or `.Buffered` for bulk transfers. The streaming server runs encoding on a separate task. Each response has at most one encoding job in flight. A cancelled request discards pending output and a failed producer terminates the connection without a successful trailer.

Use `window_bits` 9–15 for gzip or 8–15 for deflate, `memory_level` 1–9 and `strategy` of `.Default`, `.Filtered`, `.Huffman`, `.RunLength` or `.Fixed`. Only set `dictionary` for a deflate client with the same bytes. The Brotli window exponent is `brotli_window` 10–24. These are tuning hints. Plasma uses fixed Huffman codes or stored blocks for incremental deflate and literal spans with long back references for incremental Brotli. The streaming encoder retains up to 32 KiB of history. Encoded bytes and compression ratios can vary between implementations.

To encode data directly use `ContentEncoder.new(encoding, options, media)`, call `encoder.write(bytes, mut output)` for each input and `encoder.finish(mut output)` once. Both append to the output, which can be drained between calls. The [live comparison](tests/stream_compression.py) decodes prefixes and final trailers independently. It also checks that a compressed event can reach a subscriber while all three body producers are waiting for frame data.

Keep this middleware off pages that mix sensitive data with caller-controlled text. The route owner makes that decision. Use the narrower helper below for public JSON with automatic exclusions.

## Public JSON

For a public GET route, return `plasma.json(items).gzip_public_json(req)` after reading the current data. Call this only on a response that everyone may read. Keep authenticated, personalised and secret-bearing responses out of this path, including routes that use custom credentials.

The method negotiates gzip or identity for a buffered 200 response of at least 1,024 bytes with type `application/json`. Both representations use `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Plasma adds `Accept-Encoding` to `Vary` and keeps existing fields. A gzip response includes `Accept-Ranges: none`. HEAD reports the selected length without a body. Refusing both encodings returns a 406 JSON error.

Smaller responses pass through unchanged. The method skips bound sessions, cookies, authorisation headers, ranges, streams, pre-encoded bodies, validators, digests and cache policies other than `no-store`. Each request uses its own bytes. In [Folio](FOLIO.md#4-work-in-two-windows), compression happens after the database lock is released.

Run `python3 -B tests/public_json.py` after installing the locked development packages. It compares [Remix compression](framework/parity/blood-public-json.mjs) with a generated Folio app for 16 choices of method and accepted encodings. It also verifies that the decompressed index matches the identity response and that HEAD reports the same size as GET.

After building the CLI, run `python3 -B tests/workspace_changes.py --engine chromium` for a 750-page workspace. The check compares the raw body lengths, verifies that gzip decodes to the same bytes and repeats the comparison after an edit and a cursor reset.

## Scope of the comparison

`python3 tests/files.py` uses the pinned Remix 3.5.0 static and compression middleware configured for gzip, then checks the same requests in memory and on both Blood HTTP adapters. It repeats the 365 cases on both adapters with prepared assets and checks refresh on restart, worker saturation, connection reuse and access middleware. Build `bin/plasma` and install the development lockfile under `framework/parity` first.

The original 90 cases use static files. A further 265 compare 53 media settings with a Remix file response and gzip middleware. They check the identity response, gzip GET and HEAD, a range request and refusal of both encodings. The development fixture checks the 41 labels in the pinned MIME package, structured suffixes, parameters and near misses. Only the comparison code uses that package. Plasma considers the declared media type without case or parameters when deciding whether to compress. It preserves the application’s Content-Type header.

Ten extra cases combine a gzip weight with `identity;q=0`. Six intentionally differ. Plasma treats the parameter name case-insensitively, so `gzip;Q=0` refuses gzip. Its decimal parser also refuses `1.01`, `.5`, `0.0001`, `1e-3` and `+1`. The pinned middleware recognises a lower-case `q` and converts its value with JavaScript's `Number`. It selects gzip in those six cases. Plasma returns 406 because the client also ruled out the uncompressed response.

Remix negotiates compression for `application/octet-stream` by default. To test the same policy on both sides, we turn off ranges on Plasma and compare that result to Remix’s default. We also compare Plasma’s default to Remix with ranges enabled. Plasma provides Content-Length on gzip HEAD, while the middleware can omit it.

The comparison treats ETags as opaque and compares decompressed payloads. Remix accepts an equal If-Range timestamp. Plasma matches the date on a versioned asset and checks the default refusal separately. Plasma keeps cache policy and representation variation on 304, sets `nosniff` on file responses and uses `no-store` for errors. Buffered short errors omit unnecessary compression negotiation. The type list is explicit and defaults unknown binary formats to ranges. Multipart ranges, Brotli, streaming compression, directory discovery and automatic caching of dynamic pages are outside this API.

For an Airspace project built with `plasma build` and `blood build airspace.main --dev -o bin/disk`, run `python3 tests/files.py --airspace /path/to/project`. This checks each file against the original source bytes, verifies cache and encoding headers and serves the standalone executable from an empty directory.

The local showcase opts into revalidation for its fixed list of files. After building the site and the host binary, run `python3 tests/files.py --site` to compare the first GET, HEAD and conditional GET for the home page, guide and every replay resource. A static deployment needs equivalent cache rules from the hosting service.

## Mount a public directory

Add `chain.add(.Static(plasma.StaticFiles { root: "public", prefix: "/assets" }))` to the [middleware](runtime/middleware.blood) before dispatch. The [worker example](tests/static_files.blood.in) includes an outer response hook. An empty prefix matches the whole URL path. A non-empty prefix matches a complete segment. A missing file, a rejected name or a method other than GET or HEAD continues through the chain.

Use a **dedicated, stable public tree**. Every file in that tree should be safe to publish. The lookup checks both the requested name and the resolved destination, including index files. Links to a sibling root, missing files and cycles are misses. Path resolution and opening the file are separate operations. Keep the tree and all its parents under application control, away from uploads, private files and concurrent writers.

- The default index order is `index.html`, then `index.htm`. Set `index: []` to omit indexes or provide an ordered list. Percent escapes in the path remain literal filename characters. Avoid names that need URL escaping.
- `filter` receives the requested name relative to the prefix before lookup. It selects requests. It cannot provide access control for linked files, aliases or the names in a directory listing.
- Set `list_files: true` to list directories without a matching index. The default listing limit is 4,096 entries. The rendered body is capped at 16 MiB. The native order places directories first, compares numeric runs by magnitude, folds Latin accents and uses the original spelling for ties. This is a portable ordering, with no dependence on a system locale.
- Pass [file response options](LAZY-FILES.md) in `response`. The optional `accept_ranges` callback receives the file. For a strong tag the optional `digest` callback receives the file metadata and the exact byte snapshot used for the response.
- `files.serve(req)` exposes a miss as `.Ok(.None)` and propagates callback errors. The middleware reports a generic 500 on error. Earlier response hooks can still modify a served file.

Run `python -B tests/static_files.py` to build a disposable native app and compare it with the pinned static middleware. The comparison checks the page title and every link, name, size and media type in order. Layout and styling are Plasma's own.
