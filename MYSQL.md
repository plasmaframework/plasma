# MySQL in Blood

[The optional MySQL workspace](adapters/mysql/workspace.blood) targets Blood 0.0.28. It has its own [lockfile](adapters/mysql/package.lock). The default Plasma runtime, SQLite applications and generated starter have no Connector/C dependency. This developer alpha is for disposable development databases.

## Try the notebook

Install the MariaDB Connector/C development package (3.4.3 or later), a C11 compiler, Python 3 and `pkg-config`. The [build helper](adapters/mysql/connector.py) looks up `libmariadb` on 64-bit macOS and Linux. On a keg-only Homebrew installation, set `PKG_CONFIG_PATH` to the connector's `lib/pkgconfig` directory and, if needed, `MARIADB_PLUGIN_DIR` to its `lib/mariadb/plugin` directory. Use a connector with TLS and the authentication plugin for your server. On Linux, install the runtime library where the system loader can find `libmariadb.so.3`. The native test runner does not inherit `LD_LIBRARY_PATH`.

For a private Linux installation outside the loader search path, set `PKG_CONFIG_PATH` to the private package configuration directory and, for an extracted sysroot, set `PKG_CONFIG_SYSROOT_DIR` to its root. With `patchelf` available, `PLASMA_MYSQL_PRIVATE_CONNECTOR=1` gives only the disposable linker copy an absolute library name. Binaries built this way depend on the private library remaining at that exact path. Unset the option before making portable builds. The helper detects `mariadb/plugin` and Debian or Ubuntu’s `libmariadb3/plugin` beside the library, preserving an explicit `MARIADB_PLUGIN_DIR`.

Set `PLASMA_MYSQL_USER`, `PLASMA_MYSQL_PASSWORD` and `PLASMA_MYSQL_DATABASE` in the environment. Set `PLASMA_MYSQL_HOST` to the server's DNS name and `PLASMA_MYSQL_CA` to the trusted CA file. The port defaults to 3306. Set `PLASMA_MYSQL_PORT` to override it. Keep credentials out of source files, browser responses and shell history.

For a disposable server on `127.0.0.1`, set `PLASMA_MYSQL_LOCAL=1`. This explicit mode requires TLS but skips certificate verification. Only the literal IPv4 loopback address is accepted. The default mode requires the trusted CA and checks Connector/C's verification status. Connector/C handles local hostnames specially. See [the Connector/C 3.4.3 release notes](https://mariadb.com/docs/release-notes/connectors/c/3.4/3.4.3) and [TLS options](https://mariadb.com/docs/connectors/mariadb-connector-c/api-functions/mysql_optionsv).

```sh
cd adapters/mysql
pkg-config --modversion libmariadb
python3 connector.py blood check --frozen
python3 connector.py blood test --release --frozen
python3 connector.py blood run notebook.main --release
```

The [notebook](adapters/mysql/example/main.blood) creates a temporary InnoDB table, binds a title and reads the generated ID on the same connection. It commits, closes the connection and prints `1. Field notes` from the owned result. The temporary table disappears on close.

## Add it to an application

Copy [the mysql member](adapters/mysql/mysql/) into your workspace, add it to `members` and keep the build helper alongside it. Add `Dep { name: "plasma.mysql", allow_ffi: true }` to the [entry package](adapters/mysql/example/package.blood), review the native access grant, run `blood pkg lock` and supply `provide { std.sys.Host, plasma.mysql.Native }` at the application boundary. The [C bridge](adapters/mysql/mysql/connector.c) delegates protocol, authentication, TLS, prepared statements and row retrieval to the installed connector. Grant FFI only to code you trust.

Prefix Blood commands with `python3 connector.py`. A different package location can be specified with `python3 connector.py --package path/to/mysql blood build …`. Blood requires package-relative include and library directories. The helper stages a private copy of the installed headers and linker input in `mysql/.connector/` for one command. It refuses to replace an existing stage and removes its own stage afterwards. On macOS a relocatable library name is resolved to the installed path in the temporary linker input. The installed library remains unchanged. The resulting native application still needs the shared library and connector plugins at runtime.

## Run a generated Plasma app

The [notes API](examples/mysql/main.blood) uses one connection and a serial `plasma.App` handler. It has no authentication. Use a private development environment and a new disposable database. Create a table there before starting the app.

```sql
CREATE TABLE notes (
    id int AUTO_INCREMENT PRIMARY KEY,
    title varchar(120) NOT NULL UNIQUE
) ENGINE=InnoDB;
```

Build the Plasma CLI and start in the checkout root. Keep the MySQL settings from the notebook in your environment.

```sh
export PATH="$PWD/bin:$PATH"
demo=$(mktemp -d) &&
(cd "$demo" && plasma new notebook) &&
cp -R adapters/mysql/mysql "$demo/notebook/" &&
cp adapters/mysql/connector.py "$demo/notebook/" &&
cp examples/mysql/main.blood "$demo/notebook/app/" &&
cd "$demo/notebook"
```

In `workspace.blood` set `members: ["runtime", "app", "mysql"]`. Keep the existing HTTP grants. In `app/package.blood` add `Dep { name: "plasma.mysql", allow_ffi: true }` to `deps` and keep the existing Plasma dependency. Also add `ffi: Ffi { symbols: [] }` directly inside `Package`. The handler supplies an application-defined layer that uses the native service. Blood requires that extra declaration even though the application imports no C symbols directly. Keep the copied `mysql/.gitignore` so that staged compiler inputs stay out of Git.

```sh
blood pkg lock
blood pkg fetch
python3 connector.py plasma test
python3 connector.py plasma build
python3 connector.py plasma dev
```

The helper keeps the compiler inputs available while the development server runs. Restart it after editing the adapter itself. In another terminal, send a JSON title to the app. `GET /notes` lists up to 100 titles in insertion order.

```sh
curl -i http://127.0.0.1:8055/notes -H 'Content-Type: application/json' -d '{"title":"Tide charts"}'
curl -i http://127.0.0.1:8055/notes -H 'Content-Type: application/json' -d '{"title":"Early draft","also":"Tide charts"}'
curl -i http://127.0.0.1:8055/notes
```

On an empty table the first request returns 201. The second conflicts with the unique title and returns 409. Both inserts in that transaction roll back, so the final response is `["Tide charts"]`. Send another unique title to check recovery. Run `python3 tests/mysql_app.py` from the checkout root with the CLI built to repeat the [generated app check](tests/mysql_app.py) against a fresh local MySQL 8.4 fixture.

## Bound statements and owned rows

Open a connection with `plasma.mysql.Database.open(config)` or `Database.open_with(config, options)`. [Config and Options](adapters/mysql/mysql/database.blood) define the settings. A successful open yields a linear connection. Arrange exactly one `defer plasma.mysql.Database.close(move db)` or close explicitly, including after a connection is retired.

Keep SQL in trusted application code. Bind data with `?` placeholders in order. Each call prepares one statement on the server. The adapter checks parameter count and whether the statement returns a result set before execution.

```blood
fn page_title(mut db: plasma.mysql.Database, id: i64)
    -> Result<Option<plasma.mysql.Row>, str> needs { plasma.mysql.Native } {
    db.one("SELECT title FROM pages WHERE id = ?", [.Int(id)])
}
```

- `execute(sql, values)` returns an affected count. An update counts matched rows, including unchanged rows. `execute_with_id` also returns the statement's `insert_id` as a `u64`.
- `query` and `all` collect owned rows. `one` distinguishes no row, one row and an error for multiple rows. Use `ORDER BY` and a bounded SQL `LIMIT`.
- `Row.columns` and `Row.values` preserve order. `row.get(name)` returns the first match. SQL `.Null` differs from a missing field. Values also support `.Text(str)`, `.Int(i64)`, `.Bool(bool)`, `.Real(f64)` and `.Blob(Vec<u8>)`.
- DECIMAL, temporal values and integers above the signed 64-bit range retain their exact text. TINYINT(1) values 0 and 1 become booleans. Binary columns return bytes. An untyped `SELECT ?` can report text metadata even for binary input. Use `CAST(? AS BINARY)` when bytes could also be valid UTF-8. Undecodable string results preserve the original bytes.
- Driver errors report numeric MySQL codes. The adapter omits server detail that can contain bound data.

## Transactions and tables

`db.transaction() { mut tx => … }` commits on `.Ok` and rolls back on `.Err`. Propagate errors with `?`. MySQL can keep a transaction active after a failed statement. Catching a statement error and returning success can commit the other writes. Nested callbacks use savepoints. `transaction_with(Transaction { isolation: .Serializable, read_only: true })` applies options at the outer boundary. The default isolation level is repeatable read. A failed rollback keeps the original error and retires the connection. Run DDL outside callbacks because MySQL can commit it implicitly.

`db.has_table(name, schema)`, `db.has_column(name, column, schema)` and `db.inspect_table(name, schema)` use the catalogue. An omitted schema means the configured database. Supply database and table names separately. The adapter quotes identifiers, including literal backticks, and limits them to 64 bytes each.

```blood
fn add_page(mut db: plasma.mysql.Database, title: str)
    -> Result<plasma.mysql.Row, str> needs { plasma.mysql.Native } {
    let .Some(pages) = db.inspect_table("pages")? else {
        return .Err("Missing pages table")
    }
    db.create(pages, [("title", .Text(title.clone()))])
}
```

Pass the resulting `TableInfo` to `create`, `find`, `update_by_key` or `delete_by_key`. Use ordinary InnoDB base tables with visible columns and stable primary keys. Each helper acquires a metadata lock and rechecks the inspected fields in its transaction. Reinspect after schema changes. Avoid temporary tables shadowing permanent tables, triggers that change keys and tables that require coercion of key values.

Use `Key.Scalar(.Int(id))` or `Key.Named([("room", .Text("blue")), ("part no", .Int(4))])`. Supply every non-null key field exactly once. These helpers support signed-range integers, character strings and binary strings as keys. Omit generated and auto-increment fields. Inserts use the statement's generated ID and any supplied primary key fields for readback. Updates cannot change primary keys. Missing rows return `.Ok(.None)` from `find`, an error from `update_by_key` and `.Ok(false)` from `delete_by_key`. Check authorisation in the application.

## Reuse connections

Open a [pool](adapters/mysql/mysql/pool.blood) once and share it with the workers in its scope. Each callback borrows one exclusive connection. A transaction and its savepoints stay on it. Close the pool after joining the workers.

```blood
let pool = plasma.mysql.Pool.new(config, plasma.mysql.PoolOptions { capacity: 4, wait_ms: 250 })?
defer plasma.mysql.Pool.close(move pool)
let rows = pool.with_connection() { mut db =>
    db.all("SELECT title FROM pages ORDER BY id LIMIT 10", [])
}?
```

Pass a `plasma.mysql.Config` and set `PoolOptions.connection` for per-connection limits. The default is four lazy connections. Choose 1 to 128. `available()` counts spare capacity, including unopened connections. The default wait of zero refuses a full pool immediately. A positive wait of at most 120,000 ms bounds admission only. Use the borrowed connection for nested work. Asking the same full pool for another connection can time out.

The pool checks an idle connection before handing it out and replaces it on failure. The adapter calls `mysql_reset_connection` and restores the database, utf8mb4 and autocommit. The C bridge [initialises Connector/C](https://mariadb.com/docs/connectors/mariadb-connector-c/api-functions/mysql_library_init) once and checks [thread support](https://mariadb.com/docs/connectors/mariadb-connector-c/api-functions/mysql_thread_safe) before allowing use. A failed reset discards that connection. The pool returns the original callback outcome, including any error. It never retries application work. If a connection fails after submitting a write, check the stored result before retrying.

The [live comparison](tests/database_pools.py) checks certificate trust on a DNS name routed to a private loopback server, two simultaneous borrowers, admission limits, handoff, temporary table cleanup, loss before and during a callback, transaction rollback and sharing the migration journal with Remix. It leaves system trust unchanged.

## Migrations

Supply the full history of `Migration { id, name, up, down }` entries to `db.migration_status(entries)` or `db.migrate(entries, options)`. Use fixed-width numeric IDs such as `001`. Status reports pending, applied, drifted and missing entries. Checksums cover the exact up script with SHA-256. `MigrationOptions` accepts `direction`, `step`, `to`, `dry_run` and `journal_table`. Choose either a step count or a target. Down includes the target. Dry runs leave a missing journal absent.

Each non-empty script is one server-preparable statement. The default journal is `data_table_migrations` in the configured database. A session named lock covers live runs and is keyed by database and journal. The runner checks each journal change. Nested migration locks and `data-table/transaction: required` are rejected. A failed unlock retires the connection.

**A migration and its journal write can commit separately.** Back up before changing a schema. After an error, check both the schema and the journal before retrying. Earlier successful steps can remain applied.

## Limits and verification

The defaults are 1,024 rows, 8 MiB of result names and values, 15 seconds for connector connect, read and write timeouts, and 5 seconds for acquiring the migration lock. Network timeouts do not give a total query deadline. The bridge fetches one row at a time and checks lengths before copying variable-width values into Blood. Connector/C has its own buffers.

Each statement accepts 64 KiB of SQL and 1,024 parameters with a 4 MiB text and binary budget. Results accept 256 columns. Table inspection accepts 128 columns, transactions 32 nested scopes and migration histories 256 entries. Use bound SQL for relations and custom queries. Supply one statement per migration script.

From the checkout root, run `python3 tests/mysql.py` with the [development lockfile](framework/parity/package-lock.json) installed and the [pinned MySQL 8.4 image](tests/mysql.py) available on a local Docker daemon. The harness builds the example and a [separate probe](tests/mysql.blood.in). It creates two disposable databases on a random loopback port, compares 74 operations with the [Remix 3.5.0 oracle](framework/parity/blood-mysql.mjs) and checks rows and journals independently with the MySQL client.

The comparison checks the signed 64-bit maximum as text from mysql2 and an integer from Blood. It checks diagnostic categories, validates independent timestamps and accounts for absent JavaScript fields represented as null in Blood. Additional checks cover stale metadata, malformed keys, limits, lock contention, failed unlock and the loss of a disposable connection during rollback. The full adapter replay used macOS and Connector/C 3.4.12 with local TLS.

An isolated Linux arm64 replay during alpha.4 development passed all four adapter tests, the notebook, 74 paired operations, adapter guards and independent SQL readback. It used Debian 12, Blood 0.0.24, Connector/C 3.4.10 and MySQL 8.4.13. A forced disconnect during rollback retired the connection and left no uncommitted row. The [generated HTTP app](tests/mysql_app.py) passed test, build and development mode. The MySQL client confirmed rollback of the duplicate pair and successful later writes. The notebook and HTTP app used a local account requiring TLS. See the [separate verified TLS and pool comparison](#reuse-connections) on Linux x86_64. Other server versions remain outside this replay.
