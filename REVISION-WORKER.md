# Reserve a worker for short edits

In a busy journal, many requests can spend a worker each waiting for the same database commit. A server can instead send small, validated text changes to one worker. That worker can take more edits while the transaction is open. Other requests can still use the rest of the pool.

Plasma leaves this option off by default. Start with the ordinary handler and measure a mix of reads and writes. A slow revision can delay other edits on the reserved worker. If a handler needs user identity, request headers or a middleware chain to decide what to write, keep that handler on the ordinary path.

## Choose the handler

The [Cirrus application](cirrus/main.blood) uses an explicit worker count. The same setup in a direct server looks like this.

```blood
let workers = plasma.Workers.for_blocking_io()
workers.dedicated_reads = true
workers.dedicated_revisions = true
```

Pass `workers` to `plasma.serve_concurrent`. Plasma can reserve the writer if all of these conditions hold.

- At least three explicit workers, no stream producers and at most 32 requests in flight. One worker handles [eligible reads](ROUTING.md#reject-invalid-public-reads-early), one handles revisions, and at least one is available for ordinary requests.
- A literal router outside development with a fixed GET using `WorkerApp.read_check`. A POST or DELETE must win for that exact path, without search constraints, and supply a decoder for the winning method and route. An ANY fallback alone does not qualify.
- An ordinary buffered request with 1 to 512 body bytes, within the router’s own limit, a target of at most 2,048 bytes and at most 4,096 bytes of header fields including each field’s line ending. Frame requests use normal dispatch.

All connections draw from the same admission limit. A disconnected client or closed queue can cancel an outstanding command. A full pool can return 503 before running a decoder. Selecting a route never raises the ordinary request limit.

## Keep one decoder

Implement `WorkerApp.revision_check(method, route)` and `WorkerApp.respond_revisions(initial, pending, stopped)` together. The `revision_check` function selects a decoder of type `fn(plasma.Request) -> Option<plasma.TextRevision>`. Selection and decoding run on the HTTP loop. Both must be deterministic and non-blocking. Keep I/O, storage work and mutations on the worker.

A decoder returning `.None` hands the original request to the ordinary handler. Cirrus uses [the same validation](cirrus/notes.blood) on both paths, so malformed JSON, cross-site requests and invalid versions keep their usual errors. A valid revision carries a key of up to 2,048 UTF-8 bytes, a signed 64-bit version and an optional body of up to 512 UTF-8 bytes. A value over either limit goes to the ordinary handler. The application still defines what the version and optional body mean. Use [document history](REVISIONS.md) separately when an editor needs to retain older revisions.

## Complete every command

Each `QueuedRevision` supplies the winning method, route name, edit and cancellation ticket. The reserved worker calls `respond_revisions` with an initial batch. It may call `pending()` to take any further commands available now. This call never waits for the next edit.

1. Recheck `stopped(ticket)` before changing a row, including after a lock wait. A command taken from `pending()` can already be cancelled.
2. Apply the same rules as the ordinary handler, including version checks and any authorisation. Use shared storage for these checks. Arrival order holds within the revision channel. Larger requests and frame requests may race a revision on a different worker.
3. Finish the transaction before returning. Include one response per command in arrival order, including every command taken through `pending()`. Preserve a response slot for a cancellation. A wrong result count gives every consumed command a 500. Plasma never retries the group.

A response follows the normal direct server rules for caching, head sizes and unavailable streams. Each job keeps its permit through completion until collection or cancellation. A disconnect after commit cannot undo the change. The [journal comparison](tests/journal.py) checks live readback, rollback and competing versions across paths. A deferred foreign key can fail at commit after a successful readback. The comparison checks that the client gets an error, that the new row disappears and that the same connection can retry after repair.

## Verify a generated project

After [building the CLI](CONTRIBUTING.md), run `python -B tests/revisions.py`. This builds a [standalone consumer](tests/revisions.blood.in) in a temporary directory. Its response text identifies the selected path for the test. An application should return the same result on either path.

The test covers exact limits, a pipelined sequence across both pools, frame redirects, cancellation, the shared bound, a wrong response count after collecting a second command, recovery and shutdown with an active writer. It also exercises eight ways the worker can stay disabled or ineligible. The [native tests](runtime/revisions_tests.blood) compare reply bytes against ordinary dispatch and verify permit ownership through queue closure.
