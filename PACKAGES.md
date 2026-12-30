# Fetch data and save it with Plasma

The HTTP client, SQLite and [S3 storage](S3.md) are independent options. Choose them when you create the app with the [Blood CLI](README.md#get-started).

| Command | What the app can use |
| --- | --- |
| `plasma new hello` | Routing, HTTP serving, HTML and in-memory requests |
| `plasma new feed --client` | The runtime plus `plasma.client` |
| `plasma new journal --sqlite` | The runtime plus `plasma.sqlite` |
| `plasma new inventory --client --sqlite` | The runtime with HTTP and SQLite |
| `plasma new archive --s3` | The runtime plus `plasma.s3` |
| `plasma new cloud --s3 --client --sqlite` | All four packages |

The CLI copies the selected packages, tests and lockfile into the project. Edit your application in `app/` and run `plasma test` from the project root. The development server also watches the package sources. These packages work without Cirrus.

> **Developer alpha.** Blood is pre-alpha. Blood’s ownership checker has known gaps. Cryptography and TLS are unaudited. Use disposable data and keep this out of production.

## Save a reply

In a fresh `inventory` project, save this as `app/inventory_tests.blood` and run `plasma test`. The test uses an in-memory database and a fake HTTP client. It opens no sockets and writes no database file.

```blood
namespace app

test "save a supplier's reply" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed, plasma.client.Fake } {
        let url = "https://supplier.example.test/item"
        plasma.client.Stub.on(.Get, url, 200, "Kelly's umbrella")
        let .Ok(reply) = plasma.client.fetch(plasma.client.Request.get(url)) else {
            assert false
            return
        }
        assert reply.ok()

        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE items(name TEXT)", []).is_ok()
        let saved = db.execute("INSERT INTO items VALUES (?)", [.Text(reply.text())])
        assert saved is .Ok(1)
        let .Ok(.Some(row)) = db.one("SELECT name FROM items", []) else { assert false; return }
        assert row.get("name").get()?.as_str() == .Some("Kelly's umbrella")
    }
}
```

The apostrophe goes through as data. Bind the value to `?` and keep the SQL in your application. The [larger inventory example](tests/inventory.blood.in) decodes a JSON reply, rolls back a failed change and commits a second one.

## Make an outgoing request

Declare `needs { plasma.client.Client }` on the function that fetches data. At the application entry point, provide `std.sys.Host` and `plasma.client.Live`. The live client accepts public HTTPS destinations and returns redirects to the caller. See [how Cirrus chooses a client](cirrus/main.blood).

1. Create a `plasma.client.Request` with `Request.get(url)` or `Request.new(.Post, url)`. Use `set_text`, `set_json` or `set_body` for a payload. GET and HEAD reject even an explicitly empty body.
2. Use `headers.set` to replace a field or `headers.append` to add another value. Names are case insensitive. Use `get_all` when separate values matter.
3. Call `plasma.client.fetch(request)`. An `.Err` means the request failed, for example through a timeout or size limit. An `.Ok(reply)` means you received a response. Check `reply.status` or `reply.ok()` for the HTTP outcome. A 404 is still a reply. At least somebody picked up.
4. Read the buffered body with `bytes()`, `text()`, `json()` or `decode<T>()`. You can read it again. JSON decoding can fail independently of the HTTP status.

`fetch_all(requests, max_in_flight)` returns one result per input in order, including individual errors. The default concurrency is 16. A request defaults to a 60,000 ms budget and an 8 MiB response limit. Set `timeout_ms` and `max_response_bytes` per request. [Cirrus](cirrus/forecast.blood) chooses four at a time, four seconds each and 256 KiB per city. The app decides when to cache a result or fall back to a saved forecast.

For tests provide `plasma.client.Fake`. Register a method and exact URL with `Stub.on`, `Stub.reply` or `Stub.timeout`. Inspect `Stub.requests()` after the call. Unmatched requests fail locally. [Lesson two](tutorial/weather.md#fetch-forecasts) compares a 503 response with a timeout.

### Cancel a request when its caller leaves

A `WorkerApp` handler can pass its `cancelled` callback to `plasma.client.fetch_cancellable(request, cancelled)` or `plasma.client.fetch_all_cancellable(requests, cancelled, 4)`. Both need `plasma.client.Client` and `std.tasks.Tasks`. The batch has the same default limit of 16 as `fetch_all`.

If the callback or the enclosing task already reports cancellation, each input returns `.Err(.Cancelled)` without validation or transmission. Otherwise, the calling task waits for completion, checking the callback at intervals of about 5 ms. A cancellation tells Blood to stop this batch and join its work. `Live` keeps completed results in their original slots and cancels unfinished transfers, including requests still in the queue. Unrelated batches can keep using the same client.

Keep the callback short and set timeouts. The check is cooperative. A custom client can ignore cancellation, and a scheduler running the operation inline cannot check the callback again until it returns. A peer may close without the server noticing immediately. Cancellation cannot undo a request that the upstream service has already processed.

The [loopback check](tests/outbound.py) disconnects a caller before headers and after a partial reply, then checks shutdown during a transfer. Run `python -B tests/outbound.py --remix` to compare the two disconnects with [Remix and Fetch](framework/parity/blood-outbound.mjs) forwarding `request.signal`. Both runs check which requests arrived at the upstream server, a separate live request and a later 418 response. Shutdown and the ordered batch results are Plasma checks.

## Work with SQLite

Open a file or `:memory:` with `plasma.sqlite.Database.open`. The connection has a single owner. Arrange to close it with `defer plasma.sqlite.Database.close(move db)` immediately after opening it. Opening a database requires `std.sys.Fs` and `std.sys.Random`. Statements use `std.sys.Clock` for SQL time, including `CURRENT_TIMESTAMP`.

Plasma asks Blood to seed SQL `random()` and `randomblob(n)` once per connection. This includes in-memory databases, read-only files and replacements created by `wipe` or `reset`. If the random source fails or returns too few bytes, the open fails and the driver closes the handle. Provide `std.sys.Host` in a native application. For a repeatable test, use `std.sys.Random.Fixed` alongside `std.sys.MemFs` and `std.sys.Clock.Fixed` as above. Keep fixed providers in tests.

Use `open_with` to pass `plasma.sqlite.Options`. The defaults are a 5,000 ms busy timeout, foreign keys off and full synchronisation. Enable foreign keys on every connection that needs them. `enable_wal()` explicitly changes a file’s journal mode. Cirrus [checks the schema first](cirrus/archive.blood).

Cirrus loads its 7,305 historical observations once per open archive. It prepares the default summary once and lets workers scan other date ranges without holding the journal lock. Restart after correcting that dataset. Journal reads and writes still use SQLite on every request. In production, the application also prepares the saved forecast cards and their JSON once per catalogue. Live forecasts follow the provider cache, and development reloads the templates.

### Share a commit across waiting writers

[Cirrus](cirrus/notes.blood) uses `plasma.CommitQueue` for edits on ordinary workers. Small, eligible changes can use [a reserved worker](REVISION-WORKER.md) with its own queue. Both use the same lock and transaction logic. The first worker starts immediately. Cirrus checks for waiting commands after acquiring the SQLite writer and applying each batch. It includes those commands in the same transaction. Edits arriving during commit wait together for one successor. There is no timer. A completed caller collects its own result without taking the database lock again.

Use one bounded queue per store and submit the same operation from every worker. The default limit is 32 outstanding commands, including uncollected replies. A full queue or a recursive submission returns an error. The selected callback runs once for the whole batch. Include every request-specific value in the command, recheck the caller’s rights and `stopped(ticket)` inside the transaction, and return one result per command in order. A stale revision can return its own conflict. A failed transaction returns an error to every member. The queue never retries a write. Close it after the workers finish.

With `queue.submit(command)` the worker receives one fixed batch. For a store that can extend a transaction, use `queue.submit_with_pending(command)`. The second argument to the callback is a function of type `() -> Vec<T>`. Pass it to a named helper as [Cirrus does in `save_group`](cirrus/notes.blood). Inside the transaction, apply the first batch and call the function to take already waiting commands. An empty result means there is nothing to take now. Never wait for more work. The original admission limit still covers every command until its reply is collected.

SQLite can run a `BEFORE INSERT` trigger before discovering an upsert conflict. A trigger can also ignore an update after changing another table. Inside a group, each edit has its own savepoint. A 409 undoes that edit’s trigger writes and preserves its neighbours. When every caller in a waiting group has disconnected, the server skips the writer lock.

The [concurrent journal check](tests/journal.py) holds an external write lock until the workers fill, then disconnects clients and changes a revision through another connection. A second test checks the rows returned by a trigger, refused stale edits, failed readbacks and recovery. The shutdown test keeps another writer open while the server joins 32 blocked requests. All three use temporary databases.

The [reader check](tests/journal_reads.py) confirms that a blocked writer and 31 readers share the admission limit. It verifies replacements, disconnects, failed reads, shutdown and ten rounds of external edits. The [weather comparison](tests/history_windows.py) compares both visible content and JSON with Remix during concurrent edits, date changes and stale submissions.

Set `WEATHER_MIXED_READS=1` in Cirrus to try an extra read-only SQLite connection when journal reads overlap this server’s own writes. The first such read can open it after the writer acquires its transaction. Each overlapping read takes its own committed snapshot. Until the edit commits, a GET may see the previous value. An external lock that blocks the writer still makes journal reads wait. Pages keep using the main connection.

Use `WEATHER_MIXED_READS=independent` to try the same read-only connection on every direct note GET or HEAD. It opens on first use, even when another process holds the writer lock. SQLite supplies a fresh committed snapshot for each statement. A read racing a commit can return the previous or the new row. After a successful edit response, a new read sees the commit or a later change. No response waits for an in-progress write just to get a newer snapshot.

Both modes check file identity around the delayed open. A busy spare or a failed read falls back to the main connection, which can block. Pages always use the main connection. With the option unset or no reliable file identity, the app uses only that connection. The [mixed journal check](tests/journal_mixed.py) races both policies against edits to the same date, including trigger failures, an external commit and a restart. Compare read and edit latency separately before choosing a policy.

`WorkerApp.respond_tracked` supplies a ticket and a check that works for other requests in the same server. Implement `respond` for local calls. Applications that only implement `respond` keep their usual cancellation callback. `Workers.available()` limits the pool to the available parallelism, Blood’s worker limit and the default admission bound.

The [worker check](tests/workers.py) disconnects the second request in a pipeline and abandons a queued request. A worker skips the queued handler once it observes the closed ticket. The request still counts towards admission until a worker can take it. Blood can pause socket reads while further pipelined bytes are buffered. A disconnect can then go unnoticed until the pending reply. Check cancellation at work boundaries and use revision checks when retrying a lost response.

### Stop a worker server

Send SIGINT or SIGTERM to ask the concurrent server to stop accepting connections and drain its workers. Keep checking each request’s cancellation callback during work that can run past a disconnect.

On macOS the HTTP loop already watches the signal descriptor. Plasma records the event token assigned by the poller. A batch containing only other ready sockets can skip a separate signal read. The initial check, a matching event, a full or empty batch and an unregistered watcher still check for pending signals. This uses the existing signal watcher and preserves the normal shutdown path. The serial server and the other platforms keep their original handling.

### Keep short reads separate from waiting writers

`Workers.for_blocking_io()` gives each admitted request a worker up to Blood’s limit. It retains the default 32-request admission bound. Use it when independent requests can wait together for one resource such as a shared commit. A larger pool may increase memory use and contention. Compare reads with writes and each separately before choosing it. The default for `serve_concurrent` stays `Workers {}`.

With an explicit count of at least two, `workers.dedicated_reads = true` reserves one of those workers for eligible reads. A valid checked request reuses the already parsed input and runs normal dispatch on that worker. The application still checks cancellation and validates the input. The reader uses the same admission bound as ordinary requests. When all slots are occupied, even an invalid read receives a 503. A long read can delay another read on that worker.

This reservation applies only to `serve_concurrent` without stream producers, in a literal router outside development, for small public requests on routes with a registered `WorkerApp.read_check`. A single worker, the automatic worker count, dynamic routes, middleware and live events all keep normal scheduling. [The server comparison](tests/read_check.py) blocks the reader, tests both directions of cancellation and checks the serialised response limit.

### Give short edits a worker

[The revision worker](REVISION-WORKER.md) takes one more slot from that same pool. Cirrus enables it for small JSON edits from lesson six. Start Cirrus with `WEATHER_NOTE_WORKER=0` to send all edits to ordinary workers. Either read policy works with both worker configurations.

### Reuse a statement

The [SQLite adapter](sqlite/prepared.blood) keeps up to two parameterised plans per connection. It reuses one `SELECT` for `one`, including reads outside a transaction. Within a transaction, `execute` can also reuse one `INSERT`, `UPDATE` or `DELETE` plan. SQL longer than 4,096 bytes takes the ordinary path. Each call binds its own values and reads the current clock. A lookup still sees the effects of triggers. The adapter clears bindings after use and discards a statement on error.

### Statement results

| Method | Result on success |
| --- | --- |
| `execute(sql, params)` | Number of rows directly changed |
| `query(sql, params)` | All rows in order, including results of `RETURNING` |
| `one(sql, params)` | `.None` or `.Some(row)`. Multiple rows cause an error. |
| `transaction()` | Callback result after commit |
| `transaction_immediate()` | Same result with the write lock acquired before the outer callback |

Each call takes one statement and positional values. Use `[]` for no parameters. Bind `.Int`, `.Real`, `.Text`, `.Blob` or `.Null`. A missing row and an SQL NULL are different. `row.get(name)` finds the first column of that name. `row.values` retains all columns in order. See [lesson five](tutorial/weather.md#explore-sydney-history) for a bound query.

Rows retain their column names, text and binary data after a subsequent query or after you close the database. A complete result from `query`, `find_many` or `create_many` transfers its text and binary buffers into the rows. A prepared statement lends its current values to Plasma, which copies them before advancing. Both paths validate UTF-8. If a later column contains invalid text, the entire call fails. Use `.Blob` for arbitrary bytes.

A transaction callback runs synchronously. Return `.Ok` to commit or `.Err` to roll back. A nested callback uses a savepoint so the parent can recover from a failed change. Use the callbacks for transaction control. Direct `BEGIN`, `COMMIT` and related commands are refused. The [database tests](sqlite/database_tests.blood) cover failed commits and subsequent writes.

### Find a row

[Read by primary key](LOOKUP.md) with `db.find(lookup, key)`. Prepare the lookup once with `table.lookup()` on an inspected table. Supply a scalar for one key column or named fields for a composite key. The lookup reuses the bound statement path and returns an optional row.

### Create a row

[Create a row](KEY-WRITES.md#create-a-row) with `db.create(table, values)`. Pass an empty list for SQLite defaults. The returned row contains the generated key and the statement’s values before any `AFTER` triggers. A missing or null key rolls back the operation.

### Create several rows

[Insert a batch](CREATE-MANY.md) with `db.create_many(table, rows)`. A field supplied by any row becomes a column in the whole statement. Missing values in that column bind SQL null. To use a default for every row, omit the column everywhere.

### Update or delete a row

[Write by primary key](KEY-WRITES.md) with `db.update_by_key(table, key, changes)` or `db.delete_by_key(table, key)`. Supply the complete declared key and choose the fields the caller may change. An update returns the statement’s row or reports an error. Deleting a missing row returns false.

### Update or delete a group

[Change matching rows](FILTERED-WRITES.md) using `db.update_many(table, changes, scope)` or `db.delete_many(table, scope)`. A `WriteScope` requires a filter or predicate. Provide both a limit and a stable order to take a page. Use `max_rows` to reject a change larger than expected. The returned count excludes trigger and cascade work.

### List matching rows

[Read a bounded page](FIND-MANY.md) with `db.find_many(table, page)`. Set an explicit order. Add equality filters, [predicates](PREDICATES.md), a limit and an offset as needed. End the order with a unique field to break ties.

[Select columns](PROJECTION.md) with `FindMany.select` or `table.projected_lookup`. Filtering, sorting and key lookups can use fields that the result omits.

[Count matching rows](COUNTS.md) with `db.count(table, page.filter, page.predicates, page.condition)` or test for one match with `db.exists(table, page.filter, page.predicates, page.condition)`. Omit all three filter arguments to include all rows.

[Load related rows](RELATIONS.md) with `db.related(source, rows, target, relation)`. Use `.HasMany` for a page per parent, `.HasOne` for the first match, or `.BelongsTo` to look up the parent of each row. A missing match leaves an empty group in the corresponding position.

[Follow two links](NESTED.md) with `db.related_nested(source, rows, middle, outer, target, inner)`. Each middle row carries its own group of child rows. Both levels share one result budget.

With a join table, [read through both links](THROUGH.md) using `db.related_through(source, rows, middle, outer, target, inner)`. Give each link its own page. The first page selects links. The second orders distinct targets for each parent. For example, three playlist entries can point to just two tracks.

### Upgrade a schema

[Inspect a SQLite schema](SCHEMA.md) with `has_table` and `has_column`. For a complete list of visible columns, indexes and foreign key references on one table, call `inspect_table` with the exact name from `table_names`.

[SQLite migrations](MIGRATIONS.md) take an ordered history of named SQL changes. Inspect `migration_status` and preview the changes with `dry_run` before calling `migrate`. Each successful step commits its own journal entry alongside the schema change. A failed step leaves the earlier commits in place.

## Comparison scope

The optional [Remix comparison](framework/parity/packages.mjs) runs inside the [development tests](CONTRIBUTING.md#compare-with-remix). It uses Fetch for HTTP and the SQLite adapter in Remix 3.5.0. The generated application has no dependency on either Node or Remix.

| Area | Compared | Still open |
| --- | --- | --- |
| HTTP | JSON POST, repeated headers, response status, invalid headers, GET with a body, invalid JSON and cooperative cancellation in workers | Streaming bodies and automatic redirect handling |
| SQLite | Bound text, blobs, real values, NULL, clock, foreign keys, timeout, nested savepoints, schema rollback, recovery after a failed commit, [primary-key lookups](LOOKUP.md), [ordered lists](FIND-MANY.md), [predicate operators](PREDICATES.md), [counts and existence](COUNTS.md), [column selection](PROJECTION.md), [direct relations](RELATIONS.md), [schema inspection](SCHEMA.md) and [transactional migrations](MIGRATIONS.md) | General table queries, schema generation, migration file loading and the wider driver matrix |

The [loopback check](tests/wire.blood.in) exercises concurrent transfers, response order, timeouts and size limits. The [weather replay](tests/weather.py) covers all seven lessons, including upgrades and an independent deployment.
