# PostgreSQL in Blood

[The optional PostgreSQL workspace](adapters/postgres/workspace.blood) uses Blood 0.0.28 and its `pg` package. The [separate lockfile](adapters/postgres/package.lock) pins `pg`, `crypto`, `tls` and `tls.io`. The adapter adds `pg` only to workspaces that use it. A normal Plasma starter already uses the two TLS packages through HTTP.

**Use a disposable development database.** Plasma is a developer alpha. Blood's cryptography and TLS, including the cryptography used by SCRAM, are pre-alpha and unaudited. Do not use this adapter in production.

## Try the notebook

Set `PLASMA_POSTGRES_URL` through your local environment. Use a PostgreSQL connection URL with a user, database and DNS hostname. The adapter requests certificate and hostname verification. The only plaintext option is an explicit `?sslmode=disable` on `127.0.0.1`. Keep credentials out of source files, shell history and browser responses.

```sh
cd adapters/postgres
blood pkg fetch
blood check --frozen
blood test --release --frozen
blood run notebook.main
```

The [example](adapters/postgres/example/main.blood) opens one connection, starts a transaction and creates a temporary table with a generated integer identity. It inserts a bound title, commits and closes the connection before reading the owned row. The expected output is `1. Field notes`. The table disappears on commit.

Copy the [postgres member](adapters/postgres/postgres/) into your workspace and add it to `members`. Use the three dependencies and capabilities in the [example package](adapters/postgres/example/package.blood). They cover `plasma.postgres`, `crypto` and `tls`. A Plasma starter already grants `tls.io` access through `http`. Keep that grant once. In a workspace without it use the `pg` grant from the [adapter workspace](adapters/postgres/workspace.blood). Run `blood pkg lock`, inspect the changes and run `blood pkg fetch`.

Supply `std.sys.Host`, `tls.Tls` and `crypto.Crypto` at the application boundary. The [notebook](adapters/postgres/example/main.blood) explicitly selects `tls.Unaudited` and `crypto.Unaudited` for development. Keep one TLS provider scope around opening, using and closing connections, including any time they spend in a pool. The provider owns the sessions. Opening a second scope for each query would lose them.

## Run a generated Plasma app

The [notes API](examples/postgres/main.blood) shares one connection across HTTP workers. Each transaction holds the lock for both inserts. This example listens on loopback and has no sign-in. Create the following table in a new disposable database and set `PLASMA_POSTGRES_URL` as above.

```sql
CREATE TABLE public.notes (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title text NOT NULL UNIQUE
);
```

Build the CLI and start in the checkout root.

```sh
export PATH="$PWD/bin:$PATH"
demo=$(mktemp -d) &&
(cd "$demo" && plasma new notebook) &&
cp -R adapters/postgres/postgres "$demo/notebook/" &&
cp examples/postgres/main.blood "$demo/notebook/app/" &&
cd "$demo/notebook"
```

Set `members: ["runtime", "postgres", "app"]` in `workspace.blood`. Keep the HTTP grants. Add the `plasma.postgres` dependency shown above to `deps` in `app/package.blood` alongside `plasma`.

```sh
blood pkg lock
blood pkg fetch
blood check --frozen
plasma build
./bin/app
```

In another terminal, send a title and then try a pair with a duplicate second title.

```sh
curl -i http://127.0.0.1:8055/notes -H 'Content-Type: application/json' -d '{"title":"Tide charts"}'
curl -i http://127.0.0.1:8055/notes -H 'Content-Type: application/json' -d '{"title":"Early draft","also":"Tide charts"}'
curl -i http://127.0.0.1:8055/notes
```

On an empty table the first request returns 201 and the second returns 409. The database rolls back both writes in the second request. `GET /notes` returns `["Tide charts"]`. Run `python3 tests/postgres_app.py` from the checkout root to repeat the [generated app check](tests/postgres_app.py) against PostgreSQL 18.7. It checks the committed rows with `psql`, confirms recovery on the same connection and checks that shutdown releases it.

## One connection, owned rows

Call `plasma.postgres.Database.open(url)` or `Database.open_with(url, options)`. The connection is linear. After a successful open, arrange exactly one `defer plasma.postgres.Database.close(move db)` or close explicitly. A retired connection still needs closing. Use a separate connection for independent work.

Keep SQL in application code. Write PostgreSQL `$1`, `$2` placeholders and pass values in order. The driver uses the extended query protocol with a bounded prepared-statement cache. Bind one statement per call, including statements with no parameters. Use an explicit cast when the database cannot infer the parameter type.

```blood
fn page_title(mut db: plasma.postgres.Database, id: i64)
    -> Result<Option<plasma.postgres.Row>, str> needs { tls.Tls, std.sys.Net, std.sys.Poll } {
    db.one(r#"SELECT title FROM public.pages WHERE id = $1"#, [.Int(id)])
}
```

- `execute(sql, values)` returns the server command count. For an update with a version predicate, check the count before reporting success.
- `query(sql, values)` and `all(sql, values)` collect owned rows. `one(sql, values)` distinguishes no row, one row and an error for multiple rows. Use `ORDER BY` and a bounded SQL `LIMIT` on application reads.
- `Row.columns` and `Row.values` keep column order. `row.get(name)` selects the first occurrence. A present `.Null` differs from a missing column. The other values are `.Int(i64)`, `.Bool(bool)`, `.Real(f64)`, `.Text(str)` and `.Blob(Vec<u8>)`. PostgreSQL `bytea` binds as binary. `NUMERIC` remains exact text. UUIDs, JSON, arrays and date/time values also retain their server text representation.
- SQL errors report a SQLSTATE code. The adapter omits server detail that might include bound data. Decide which user-facing response is appropriate in the application.

## Transactions and table operations

`db.transaction() { mut tx => … }` commits on `.Ok` and rolls back on `.Err`. Nested callbacks use savepoints. `transaction_with(Transaction { isolation: .Serializable, read_only: true })` applies hints at the outer boundary. A failed PostgreSQL transaction cannot become a reported success if a callback catches and ignores a query error. A failed rollback keeps the initiating error and retires the connection.

`db.has_table(name, schema)` and `db.has_column(name, column, schema)` check the catalogue. `db.inspect_table(name, schema)` returns optional metadata for an ordinary or partitioned table. The schema defaults to `public`. Supply names separately. Literal dots, spaces and double quotes remain part of a name. Each identifier is limited to 63 bytes. Reinspect after DDL.

Pass the resulting `TableInfo` to `create`, `find`, `update_by_key` or `delete_by_key`. Each operation locks the relation and rechecks the snapshot in its transaction. Inserts use database defaults for omitted columns. Insert and update use `RETURNING *` to read the row from the same statement, including generated identities. A failed insert can consume an identity. Always use the returned key.

```blood
fn add_page(mut db: plasma.postgres.Database, title: str)
    -> Result<plasma.postgres.Row, str> needs { tls.Tls, std.sys.Net, std.sys.Poll } {
    let .Some(pages) = db.inspect_table("pages", "public")? else {
        return .Err("Missing pages table")
    }
    db.create(pages, [("title", .Text(title.clone()))])
}
```

Use `Key.Scalar(.Int(id))` for a single-column key and `Key.Named([("room", .Text("blue")), ("part no", .Int(4))])` for a composite key. Every key field must appear exactly once and be non-null. Missing rows give `.Ok(.None)` from `find`, an error from `update_by_key` and `.Ok(false)` from `delete_by_key`. Check ownership and authorisation separately.

## Reuse connections

Open a [pool](adapters/postgres/postgres/pool.blood) once and share it with the workers in its scope. Each callback borrows one exclusive connection. A transaction and its savepoints stay on it. Close the pool after joining the workers.

```blood
let pool = plasma.postgres.Pool.new(url, plasma.postgres.PoolOptions { capacity: 4, wait_ms: 250 })?
defer plasma.postgres.Pool.close(move pool)
let rows = pool.with_connection() { mut db =>
    db.all("SELECT title FROM pages ORDER BY id LIMIT 10", [])
}?
```

Pass a `str` and set `PoolOptions.connection` for per-connection limits. The default is four lazy connections. Choose 1 to 128. `available()` counts spare capacity, including unopened connections. The default wait of zero refuses a full pool immediately. A positive wait of at most 120,000 ms bounds admission only. Use the borrowed connection for nested work. Asking the same full pool for another connection can time out.

The pool checks an idle connection before handing it out and replaces it on failure. PostgreSQL clears client statement names and runs `DISCARD ALL`. A failed reset discards that connection. The pool returns the original callback outcome, including any error. It never retries application work. If a connection fails after submitting a write, check the stored result before retrying.

The [live comparison](tests/database_pools.py) checks certificate trust on a DNS name routed to a private loopback server, two simultaneous borrowers, admission limits, handoff, temporary table cleanup, loss before and during a callback, transaction rollback and sharing the migration journal with Remix. It leaves system trust unchanged.

## Migrations

Supply the full history of `Migration { id, name, up, down }` entries to `db.migration_status(entries)` or `db.migrate(entries, options)`. Use fixed-width digit IDs such as `001` and `002`. Status reports pending, applied, drifted and missing entries. The checksum is SHA-256 over the exact up script. `MigrationOptions` supports `direction`, `step`, `to`, `dry_run` and `journal_table`. Choose either a step count or a target. Down includes the target. A dry run leaves a missing journal absent.

Each nonempty script is one PostgreSQL command. Split multi-command migrations into separate entries. Each step and its journal write commit together. Earlier successful steps survive a later failure. The default journal is `public.data_table_migrations`. Custom journal names are lower-case identifiers in `public`. A session advisory lock keyed by the journal name covers the entire live run, with the configured lock timeout. A nested migration lock is refused. An unlock failure retires the connection. Explicit transaction commands and `data-table/transaction: none` are refused.

## Limits and verification

The defaults are 1,024 result rows, 8 MiB of result names and cell bytes, 32 cached statements, a 15 s statement timeout and a 5 s lock timeout. [Options](adapters/postgres/postgres/database.blood) sets these limits. The driver buffers a complete reply before Plasma checks the result budget. Bound large reads in SQL. For raw writes with `RETURNING`, use a transaction callback to roll back on decoding or limit errors.

A statement accepts up to 64 KiB of SQL and 1,024 parameters with a 4 MiB binding budget. Results accept 256 columns. Table inspection accepts 128 columns, transaction nesting 32 scopes and migration histories 256 entries. Use bound SQL for relations and custom queries.

From the checkout root, run `python3 tests/postgres.py` with Blood's dependencies cached, the [development lockfile](framework/parity/package-lock.json) installed and Docker image `postgres:18.7-alpine` available locally. The [harness](tests/postgres.py) creates and removes a private loopback fixture. It builds the notebook and a [separate probe](tests/postgres.blood.in) and compares 74 operations with the [pinned Remix 3.5.0 reference](framework/parity/blood-postgres.mjs). It verifies saved rows and journals independently with `psql`.

The comparison checks the exact signed 64-bit maximum as text from Node and an integer from Blood. It checks diagnostic wording by error category, validates independent timestamps, and accounts for absent JavaScript fields represented as null in Blood. Additional adapter checks cover lock contention, failed unlock, a lost connection during rollback, stale metadata, rejected keys and bounded results. The disposable test uses loopback SCRAM. See the [separate verified TLS and pool comparison](#reuse-connections). Other PostgreSQL versions remain outside this replay.

A Linux arm64 replay during alpha.4 development passed all four adapter tests, the notebook, all 74 paired operations and the [generated HTTP app](tests/postgres_app.py). Blood 0.0.24 and Node 24.24.0 ran on Debian 12 with an isolated PostgreSQL 18.7 service. Independent `psql` reads confirmed rollback, reuse of the same connection and release of the migration locks.
