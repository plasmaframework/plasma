# Receiving and storing uploads

A small form can use [buffered multipart middleware](ACTIONS.md). For larger attachments, `serve_uploads` gives one named action an incremental HTTP/1 request reader. It stages file contents outside the document root, validates the complete form and gives your handler bounded reads. The handler decides which files to keep.

See [lazy files and snapshots](LAZY-FILES.md) to read ranges, join sources or keep a copy in memory.

For per-file callback choices or direct access to arbitrary byte chunks, see [multipart readers](PARTS.md).

## Try Parcel

```sh
plasma new parcel --uploads
cd parcel
blood pkg fetch
plasma test
plasma dev
```

Inspect a small batch at `/`, then follow **Save a larger file on this server** to `/store`. Choose a disposable file larger than 1 MiB. Saving follows a 303 redirect. Refreshing reads the current metadata without uploading again. Try an oversize replacement and check the earlier object remains. Remove the file before finishing.

The [runnable starter](tutorial/uploads/main.blood.in) keeps one object in `out/parcel/files`. Anyone who can reach this demo can see its metadata, replace it or remove it. Use disposable sample data only. Keep both the store and staging directory outside public asset roots. Plasma is a developer alpha and Blood is pre-alpha.

## Choose a route

Register a body method such as `router.add("POST", "/files", "publish")`. Give it a dedicated action name. The following code runs inside a `provide` block with `std.sys.Host`, `std.tasks.PoolTasks`, a `plasma.WorkerApp` and a `plasma.Pipeline`. Use `plasma.Pipeline.Empty` for an app with no middleware.

```blood
let rule = plasma.UploadRoute {
    action: "publish",
    directory: "private/staging",
    max_body: 9 * 1024 * 1024,
    max_text: 16 * 1024,
    limits: plasma.UploadLimits {
        max_parts: 4, max_files: 1,
        max_file_size: 8 * 1024 * 1024,
        max_total_size: 8 * 1024 * 1024 + 16 * 1024,
    },
}
plasma.serve_uploads(router, "Files", host, port, rule)
```

The listener matches the original request method, path and query before selecting a cap. Only multipart bodies resolving to this action can use its allowance. GET, HEAD, non-multipart bodies and other actions retain `router.max_body`, which defaults to 8 KiB. The ordinary `serve`, `serve_pipeline`, `serve_concurrent` and `Router.fetch` paths remain buffered.

| Setting | Default | What it bounds |
| --- | ---: | --- |
| `max_body` | 42 MiB | Decoded HTTP payload, including multipart boundaries, part headers and padding |
| `limits.max_parts` | 1,000 | All parts, including unnamed parts |
| `limits.max_files` | 20 | Named file parts |
| `limits.max_header_size` | 8 KiB | Headers of a single part |
| `limits.max_file_size` | 2 MiB | Each part, including text |
| `limits.max_total_size` | 41 MiB | Combined part content |
| `max_text` | 64 KiB | Named text values retained in memory |
| `max_staged_bytes` | 0 (disabled) | File payload bytes held by all active requests across this server’s listeners |
| `timeout_ms` | 60,000 | Time to receive a request once a worker takes the socket |
| `progress_ms` | 10,000 | Gap between reads, also the final response write budget |
| `workers` | 4 | Active requests, clamped to Blood’s worker limit |

Blood’s HTTP connection reader decodes Content-Length and chunked framing. It separately bounds chunk extensions, trailers and wire overhead. Each request reads up to 16 KiB at a time. The multipart reader carries an incomplete header or possible delimiter into the next read. Text values, metadata and the list of temporary paths remain in memory. Keep part counts, header sizes and text limits small enough for every concurrent request. The body cap must be positive and fit in 32 bits.

### Share a staging limit

Set `UploadRoute.max_staged_bytes` to bound simultaneous temporary file data. Parcel allows 16 MiB across its four workers. Each worker reserves actual bytes before writing, including chunked input, and holds them through the handler. Normal cleanup releases space on success, refusal, cancellation and disconnect. If removal reports an error the listener keeps that request's reservation and logs the failure.

A request exceeding a limit on its own receives 413. A request that would fit after other workers finish receives 503 when they hold too much space. Retry with a new request. The limit can be reached after `100 Continue`. An incomplete form never reaches the action.

To serve the same app at multiple addresses in one process, pass a non-empty list of `plasma.ServerOptions` to `plasma.serve_uploads_on(router, name, endpoints, rule)`. Every listener uses the same router, workers, admission queue, staging directory and byte limit. All binds must succeed before Plasma announces any address. A busy port can use the entire allowance. The existing `serve_uploads` call serves one address.

The counter belongs to one server invocation. It excludes multipart headers, text fields, filesystem overhead, abandoned files from an earlier process, copies made during publication and retained objects. Use a private staging directory per server. Budget extra disk space for publication and enforce persistent quotas separately.

For a persistent example, [private Folio](tutorial/workspace/README.md#limit-stored-images-per-member) records the authenticated first uploader of each distinct image. The owner check and insert share a SQLite writer transaction. Parcel has no authenticated users and keeps its single shared object.

## Authorise, validate and publish

1. Before sending `100 Continue`, Plasma checks the declared length and direct HTTP cross-site signals. In your Pipeline, implement `fn check_upload(req: plasma.Request) -> Option<plasma.Response>` to refuse an unauthorised sender or quota violation using the matched parameters and headers. This runs before any multipart parsing. A missing Origin header does not establish identity.
2. On this route Plasma applies the smallest limits from the rule and any matching `.Multipart` hooks. Malformed forms fail strictly even if a buffered hook allows suppression. Invalid form data returns 400, exceeded limits return 413 and a read timeout returns 408. Early transport refusals may precede middleware. Normal form errors unwind hooks entered before the failing multipart step.
3. A valid request enters the pipeline with `req.form` ready and `req.body` empty. `req.form.order` retains the submitted order. `.MethodOverride` can select another method mapped to the same action. An override cannot move staged attachments into another action. `Router.fetch_child` starts with a fresh form.
4. Validate fields, names and content before saving. A multipart filename, field name or type is untrusted metadata. Use a server-selected key and authorise deletion independently. Store files outside the static tree. Apply per-owner quotas and allow temporary space for concurrent staging and replacement copies.

```blood
let .Some(file) = req.form.file("doc") else { return plasma.text("Missing file", 422) }
let .Ok(store) = plasma.FileStore.open("private/files") else { return plasma.text("Storage unavailable", 500) }
match store.put("latest", file, cancelled) {
    .Ok(_) => plasma.redirect("/files", 303),
    .Err(.Cancelled) => plasma.text("Cancelled", 503),
    .Err(.Storage) => plasma.text("Storage unavailable", 500),
}
```

A handler using `FileStore.put` needs `std.sys.Fs` and `std.sys.Clock`. Use `file.save(path, cancelled)` when your app needs a plain file at a chosen path and the parent directory already exists. Both writers check cancellation between 64 KiB copies and before publication. A disconnect observed after the rename cannot undo a completed publication.

### Check access before receipt and again before a write

The [protected upload example](tests/upload_policy.blood.in) checks a bearer credential and the team in the URL before accepting a body. The early check sees a separate request. Run the same verifier in a scoped `.Before` hook to establish the handler's identity again. A valid preflight alone gives no access to a file. The fixture uses a fixed demonstration credential. Replace it with your application's verifier.

[The integration test](tests/upload_policy.py) checks the first HTTP reply, including when the staging directory is unavailable. It also compares a 1 MiB file byte for byte and checks the previous version after disconnect.

## Read without loading the whole file

`file.size()` and `file.read_chunk(offset, limit)` work with buffered and staged uploads. The default limit is 65,536 bytes. Reads at or beyond the end return an empty vector. A staged file has an empty `bytes` vector even when its size is non-zero. To wrap bytes already in memory, use `plasma.Upload.from_bytes(field, name, media_type, move bytes)`. This replaces direct `plasma.Upload` literals in application code and tests because the staging fields are private. The [Folio media test](tutorial/workspace/app/media_tests.blood.in) shows the change for a buffered upload.

Reuse one descriptor when iterating. This example runs in a helper returning `Result<(), plasma.SaveError>` with `std.sys.Fs` available.

```blood
let reader = file.open_reader()?
defer reader.close()
let at = 0u64
while at < reader.size {
    if cancelled() { return .Err(.Cancelled) }
    let chunk = reader.read_chunk(at)?
    // Validate or forward this chunk here.
    at += chunk.len()
}
.Ok(())
```

Call `serve_uploads` or `serve_uploads_on` on the main thread before starting other workers. It opens the interrupt and termination signal watcher before creating its worker threads so that they inherit the signal mask on Linux. On `SIGINT` or `SIGTERM` the listener stops accepting requests and asks active workers to cancel. Check `cancelled()` during long-running work.

The request owns its staging paths through the handler and middleware unwind. Never retain or return `file.staged_path()`. Staging is cleaned up on normal completion, validation failures, detected disconnects and orderly shutdown. A process crash or filesystem error can leave private temporary files. Retire these only when their owning process has stopped.

## Work with the filesystem store

`FileStore.open(directory)` creates a missing directory. Keep the root and its parents under application control. New store and staging roots use mode 0700 on POSIX and new files use 0600. Existing directories retain their permissions. The root itself must be a directory. A submitted key becomes a fixed-length digest filename. Stored names never contribute to that path.

| Operation | Result |
| --- | --- |
| `put(key, upload, cancelled)` | A `StoredFile` with metadata and content published in one same-directory rename. An optional fourth argument supplies `.Some(modified_ms)`. |
| `get(key)` and `has(key)` | Optional stored file and existence check. A missing key differs from a read or metadata error. |
| `stored.metadata` | The key, name, media type, byte size and last modification time in Unix milliseconds. |
| `stored.read_chunk(offset, limit)` and `stored.open_reader()` | Bounded content reads. An open reader stays on the object it opened across replacement. |
| `list(prefix, limit, cursor)` | Metadata in digest order. Pass the returned optional cursor for another page. The defaults are all keys and 32 results. |
| `remove(key)` | True when removed, false when already absent. |

Metadata and payload share a private file. Encoded metadata is limited to 64 KiB. A later open rechecks metadata, but equal metadata does not identify a unique revision. Coordinate concurrent edits to the same key in the application. There is no multi-object transaction, crash-durability guarantee or snapshot across list calls. Listing scans directory entries.

## Choose object storage

Use [the optional S3 package](S3.md) for a trusted development bucket. `Store.put` accepts the same buffered or staged `plasma.Upload`, with a server-selected key and the request cancellation check. Choose the filesystem or object storage at the application boundary.

## Scope and verification

The opt-in listener uses one HTTP/1 request per connection and buffered responses. It queues at most one additional socket per worker and attempts a 503 when full. Use the existing streaming response server for response producers and live event channels. Direct HTTP, cooperative cancellation and a trusted private filesystem are assumed. A peer that half-closes its socket can be treated as disconnected. TLS termination and proxy-origin configuration require separate integration.

The [development comparison](framework/parity/blood-uploads-stream.mjs) uses the locked Remix form parser, its streaming entry point and the filesystem store. Plasma exposes a validated, request-scoped file instead of invoking an application stream callback while a part is incomplete. The disk format, digest ordering and cursor values are Plasma-specific.

Run `blood run plasmac.main -- bundle`, then `python tests/upload_stream.py` and `python tests/uploads.py` in the documented test environment. The streaming suite compares 60 multipart cases in both ordinary and one-byte chunked requests. It checks metadata, cancellation, paging and deletion, then exercises a generated Parcel server with multi-MiB files, partial connections, a restart, interrupted replacements and script-free Chromium, Firefox and WebKit. The existing suite covers the buffered path independently.

On a host where Blood permits at least four workers, add `--full-pool` to `tests/upload_stream.py`. Three uploads hold 15 MiB while a fourth tests the exact remaining allowance, refusal and retry. The two-port check distributes the same load across both listeners and tests a failed second bind. In a fresh server four unfinished replacements each stage 4 MiB. Four more sockets wait, and the excess socket receives 503. Linux reports the server process's peak resident memory so far from `/proc` at this point. Disconnecting one upload lets the pending reads finish. The test fills the queue again, stops the server under both signals and checks for closed sockets, an empty staging directory and unchanged stored bytes. This also works with `--http-only`.

On Linux, run `python3 -B tests/upload_stream.py --memory-only` to build Parcel once and exercise the queue with 64 KiB, 1 MiB and 4 MiB per worker. This needs four workers and cached Blood dependencies. It starts a fresh server for each size and signal. The process high-water mark excludes the client, staging filesystem and its page cache. Measure their costs separately.
