# Parallel data loaders

Use `plasma.client.fetch_all` for a batch of HTTP requests. Use a `plasma.Loader` when one screen combines independent reads such as a local catalogue, a query and a remote feed. Every job produces its own result. A missing catalogue can leave the feed visible.

## Define the sources

Implement a shareable service with application-owned keys. This example uses the optional `--client` package.

```blood
layer Sources: plasma.Loader needs { std.sys.Fs, plasma.client.Client } {
    fn load(key: str, cancelled: || -> bool) -> Result<Vec<u8>, str> {
        if cancelled() { return .Err("Stopped") }
        if key == "catalogue" {
            let bytes = std.sys.Fs.read_regular_bounded_nofollow("catalogue.txt", 1024) ?? {
                return .Err("Missing catalogue")
            }
            return .Ok(bytes.into_vec())
        }
        if key == "feed" {
            let request = plasma.client.Request.get("https://feed.example/positions")
            request.timeout_ms = 2000
            request.max_response_bytes = 1_048_576
            let .Ok(response) = plasma.client.fetch(request) else { return .Err("Feed unavailable") }
            if !response.ok() { return .Err("Feed failure") }
            return .Ok(move response.body)
        }
        .Err("Unknown source")
    }
}
```

Choose keys on the server. Keep destinations and paths fixed or allow-listed, and bind SQL values. Bound each source's payload. Validate JSON and escape untrusted text before including it in HTML. Return a safe error message to the UI.

## Collect or process results

Provide `std.sys.Host`, `plasma.client.Live`, `Sources` and your application layer at the host boundary. The live client includes the task pool. Own one `plasma.LoadCache.new()` in the application layer. Declare `needs { plasma.Loader, std.sys.Clock, std.tasks.Tasks }` there and add `defer plasma.LoadCache.close(move cache)` to release it after workers stop.

Inside `WorkerApp.respond` or `WorkerApp.frame`, pass through the supplied cancellation callback.

```blood
let jobs = [
    plasma.Load { key: "catalogue", ttl_ms: 60_000 },
    plasma.Load { key: "feed", timeout_ms: 3000 },
]
let rows = cache.load_all(jobs, cancelled, 2)
```

`rows[0]` belongs to the catalogue even if the feed finishes first. Each `Result<Vec<u8>, plasma.LoadError>` contains owned bytes or `.InvalidKey`, `.Timeout`, `.Cancelled` or `.Failed(message)`. A key must have 1–2048 bytes.

To react as each read finishes, replace the final line with a callback.

```blood
let ready: Vec<str> = []
cache.load_each(jobs, cancelled, 2) { index, move row =>
    if row.is_ok() { ready.push(jobs[index].key.clone()) }
}
```

The callback runs serially on the submitting task, once per input, including jobs skipped after cancellation. Use it to publish progress or prepare a fragment. A callback alone does not flush an HTTP response. Both methods join their workers before returning.

## Limits and sharing

- A client can close its sending side after writing a complete request and still receive its response. A connection reset signals cancellation to the active loader. Once the scheduler observes cancellation, it skips any queued reads for that request.
- The concurrency limit applies per batch and is clamped to 1–32. `load_all` defaults to four. A single-lane scheduler runs reads serially.
- Each job has a 30-second default budget from batch submission, including queueing and waiting for a shared read. Zero expires immediately. Cancellation is cooperative. Check `cancelled()` between chunks of work and set timeouts on blocking operations. A non-cooperative call can delay shutdown or delivery of a timeout.
- A zero TTL, the default, bypasses sharing. A positive TTL lets concurrent requests for the same key share one read. Each caller keeps its own deadline. A surviving reader can retry if the first reader cancels or times out. Failures never enter the cache.
- TTL starts when a successful value is saved. The shorter of the saved and requested TTLs applies. The cache holds at most 64 entries and 16 MiB of keys and payloads by default. Set both limits with `plasma.LoadCache.new(max_entries, max_bytes)`. Oversized values go directly to callers. Expired entries go first, followed by the oldest insertions.
- Share a cache only within one trust boundary. Include every input that changes the response in the key. Leave user-specific data uncached unless the key and cache isolate it to the authorised user.

[The runnable worker](tests/loaders.blood.in) uses a controlled HTTP service and a real file in a deferred frame. With the CLI built, run `python3 tests/loaders.py` to check bounded overlap, partial failures, deadlines, reuse, disconnects and shutdown on loopback. Run `blood test runtime/loaders_tests.blood` for the cache and cancellation checks.
