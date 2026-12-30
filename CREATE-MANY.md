# Import several rows together

Use `db.create_many(table, rows)` when a single failure should cancel a whole import. Here three tracks arrive together. Only one has a rating. All three inherit the table’s default review state.

Run `plasma new catalogue --sqlite`. Save this test in `app/guide_tests.blood` in the generated project and run `plasma test` there.

```blood
namespace app

test "import tracks with an optional rating" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let ddl = "CREATE TABLE tracks(id INTEGER PRIMARY KEY, title TEXT UNIQUE, rating INT DEFAULT 0, state TEXT DEFAULT 'new')"
        assert db.execute(ddl, []).is_ok()
        let .Ok(.Some(tracks)) = db.inspect_table("tracks") else { assert false; return }
        let rows: Vec<Vec<(str, plasma.sqlite.Value)>> = [
            [("title", .Text("Ferry"))],
            [("rating", .Int(4)), ("title", .Text("Station"))],
            [("title", .Text("River"))],
        ]
        let .Ok(saved) = db.create_many(tracks, rows) else { assert false; return }
        assert saved.len() == 3
        for row in saved {
            assert row.get("id").get()?.as_i64().is_some()
            assert row.get("state").get()?.as_str() == .Some("new")
            if row.get("title").get()?.as_str() == .Some("Station") {
                assert row.get("rating").get()?.as_i64() == .Some(4)
            } else {
                assert row.get("rating").get()? is .Null
            }
        }
        let retry: Vec<Vec<(str, plasma.sqlite.Value)>> = [
            [("title", .Text("Bridge"))], [("title", .Text("River"))],
        ]
        assert db.create_many(tracks, retry).is_err()
        let .Ok(total) = db.count(tracks) else { assert false; return }
        assert total == 3
    }
}
```

## Defaults and missing fields

Every row uses the same column list, in order of first appearance across the batch. In the example, `rating` appears on one track, so the two missing ratings become SQL null. No row supplies `state`, so the default applies to all three. Explicit `.Null` binds SQL null. SQLite can generate a new `INTEGER PRIMARY KEY` when the key is absent or null.

An empty batch succeeds with an empty result and performs no table lookup. A non-empty batch needs at least one explicit field somewhere in the batch. To request defaults alone for a single row, use [`db.create(table, [])`](KEY-WRITES.md#create-a-row). Choose allowed fields in your app and check the caller’s permissions before importing. Within a row every column name must be unique and match the inspected spelling.

## Commit and readback

The [writer](sqlite/create_many.blood) checks the main table’s inspected metadata in an immediate transaction or a nested savepoint. Reinspect after a migration. The [same metadata limits](KEY-WRITES.md#what-is-committed) apply as for one row.

It builds the driver’s bindings directly from the input rows, then runs one `INSERT OR ABORT … RETURNING *` statement and reads every result before reporting success. You can reuse the original text and binary values after either success or failure. The returned rows own their values. Every input must yield a row with a complete, non-null declared primary key. If a late row conflicts, a trigger skips a row or a value cannot be decoded, the batch rolls back. With foreign keys enabled, a deferred reference can fail at commit. A successful nested call still depends on the outer transaction committing.

Returned rows describe the statement before `AFTER` triggers. A trigger could move or remove one of those rows. Use a [fresh lookup](LOOKUP.md) if you need the stored state. Identify each row by its key when relating results to inputs. The comparison checks the order returned by the pinned drivers.

## Limits

| Quantity | Maximum |
| --- | ---: |
| Rows, including empty rows | 1,000 |
| Distinct supplied columns across the batch | 128 |
| Bound parameters, including missing values | 32,766 |
| Rows multiplied by inspected table columns | 128,000 |
| Supplied text and binary values combined | 16 MiB |
| Returned column names, text and binary values combined | 16 MiB |

The parameter count is the number of rows multiplied by the number of distinct supplied columns. The result budget includes column names once per row. These limits apply to the fields. The SQLite driver also needs memory to execute the statement and retain results. For larger imports, divide the data into smaller batches. Keep the same field set across batches if missing fields must remain null. Use a surrounding transaction if every batch must succeed together.

Use the optional [table mode](KEY-WRITES.md#choose-the-key-rules) to follow the pinned driver's key and returned-row conventions. The comparison below describes the guarded default.

## Scope of the comparison

The [generated app test](tests/create_many.py) compares 36 cases with Remix 3.5.0 `db.createMany(table, rows, { returnRows: true })` and independent SQLite, including 17 refusals. Each operation reopens the file and checks every stored table, integrity and references. It covers mixed fields, omitted values, generated and composite keys, Unicode, blobs, conflicts within a batch and with existing rows, deferred references and triggers.

Six cases check deliberate differences. Plasma requires a declared primary key and rejects missing or explicit null keys if they remain null after insertion. The pinned adapter also accepts a shortened result after a trigger skips one or more rows. Plasma rolls back the entire batch, including any trigger log. The [native tests](sqlite/create_many_tests.blood) also cover stale metadata, duplicate fields, rollback inside an outer transaction and the limits on rows, columns and bindings.

After [setting up the CLI and reference packages](CONTRIBUTING.md), run `python -B tests/create_many.py`. The comparison excludes automatic timestamps, application hooks, type conversion and related rows. See [filtered writes](FILTERED-WRITES.md) for changes and deletions.
