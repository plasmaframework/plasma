# Live event channels

Plasma can send named updates to several browsers from a single Blood server. A listening connection stores a cursor into a shared, bounded history. It uses no request worker or stream producer while idle.

## Join a channel

Register a GET route and provide the event log around both the handler and the server. The [runnable example](tests/events.blood.in) uses a temporary loopback server.

```blood
namespace app

layer Board: plasma.WorkerApp needs { plasma.Events } {
    fn respond(req: plasma.Request, _cancelled: || -> bool) -> plasma.Response {
        if req.route == "events" { return plasma.event_stream(req, "board") }
        plasma.error(404, "Unknown route")
    }
}

pub fn main() -> u8 {
    provide { std.sys.Host, std.tasks.PoolTasks, plasma.Events.Memory(plasma.EventOptions {}), Board } {
        let router = plasma.Router.new()
        router.add("GET", "/events", "events")
        match plasma.serve_live(router, "Board", "127.0.0.1", 8055) {
            .Ok(_) => 0,
            .Err(e) => { std.sys.Stdio.eprintln(e); 1 },
        }
    }
}
```

Use `plasma.serve_live_pipeline` when providing a middleware chain. The ordinary concurrent server keeps events disabled. `Router.fetch` exposes the response headers and streaming flag without retaining a listener. Authorise each subscription and mutation in the application. Channel names and event IDs are visible to clients and convey no access rights.

If your application starts background publishers before serving, open `std.sys.Signals.open([.Int, .Term])` on the parent thread **before** forking. Pass the watcher to `plasma.serve_live_watched(router, name, host, port, signals, workers)` with your pipeline or `plasma.Pipeline.Empty`. Join the publishers before closing the watcher. This ensures Linux tasks inherit the signal mask and lets the server handle interruption and termination. The [background publisher](tests/events.blood.in) shows the order.

## Send a change

After committing a successful write and releasing application locks, call `plasma.Events.publish("board", "changed", std.json.encode(snapshot))` from a handler or a background task. It returns the opaque ID on success or a validation or capacity error. A successful publication records one entry even when nobody is connected. It wakes the reactor outside the log mutex. Several concurrent publishers can commit and notify in different orders, so include an application revision with each state update.

```js
const events = new EventSource('/events')
events.addEventListener('open', reloadSnapshot)
events.addEventListener('reset', reloadSnapshot)
events.addEventListener('changed', event => applyIfNewer(JSON.parse(event.data)))
```

Implement `reloadSnapshot` with a GET of the current application state. Apply only newer revisions to prevent a late GET from overwriting a delivered event. Call `events.close()` when leaving the page or disposing the component.

The first subscription follows new updates. The browser supplies `Last-Event-ID` on reconnect. Plasma sends only subsequent records while the cursor is still covered. A stale or unknown cursor, including after a process restart, produces a `reset` event containing `{}` at the current tip. A slow client that falls behind the retained history gets the same instruction. Application snapshots and persistent logs belong in application storage.

## Bounds and failure cases

| EventOptions field | Default | Accepted range |
| --- | ---: | --- |
| channels | 32 | 1–64 |
| history | 32 | 1–64 records per channel |
| subscribers | 64 | 1–256 open subscriptions |
| heartbeat_ms | 15000 | 100–60000 milliseconds |

Use a fixed set of channel names. The store reserves each channel on its first successful publication and keeps it until the layer ends. Disconnects release subscriber capacity while preserving history for reconnects. A full listener pool returns HTTP 503 with a one-second retry hint. Each connection shares the HTTP transport’s bounded send queue. Idle connections receive comment heartbeats on the reactor tick.

- Channel names take 1–96 ASCII letters, digits or `-_.:/`. Event names take up to 64 ASCII letters, digits or `-_.`. An empty event name uses the browser's `message` event. Plasma reserves `reset`, `open` and `error`.
- One event must fit in 16 KiB after encoding, including a maximum-width ID. Each data line receives its own prefix. Send a small revision or invalidation and fetch large data separately.
- Duplicate or oversized cursors (more than 128 bytes) receive HTTP 400. A HEAD request and a refused response consume no event slot. Keep the event response at HTTP 200 with its original media type and empty body.
- The event store belongs to one running server. There is no replication across processes.

Rebuild `bin/plasma`, then run `python -B tests/events.py` with the integration environment from [CONTRIBUTING.md](CONTRIBUTING.md). The checks exercise real sockets, an interrupted connection in three browsers, and an independent publisher waking an idle server.
