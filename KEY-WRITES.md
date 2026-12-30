# Create, update or delete one row

A booking belongs to one room on one day. Create two bookings using the default start time, then change the one in the west room. The booking in the east room keeps its original time.

Run `plasma new bookings --sqlite`. Save this test in `app/guide_tests.blood` and run `plasma test` in the generated project.

```blood
namespace app

test "reschedule one booking" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let create = "CREATE TABLE bookings(day TEXT, room TEXT, start TEXT DEFAULT '10am', PRIMARY KEY(room,day)) WITHOUT ROWID"
        assert db.execute(create, []).is_ok()
        let .Ok(.Some(bookings)) = db.inspect_table("bookings") else { assert false; return }
        for room in ["East", "West"] {
            let values: Vec<(str, plasma.sqlite.Value)> = [("day", .Text("Mon")), ("room", .Text(room.clone()))]
            let .Ok(saved) = db.create(bookings, values) else { assert false; return }
            assert saved.get("start").get()?.as_str() == .Some("10am")
        }
        assert db.create(bookings, [("day", .Text("Mon")), ("room", .Text("West"))]).is_err()
        let key = plasma.sqlite.Key.Named([("day", .Text("Mon")), ("room", .Text("West"))])
        let .Ok(row) = db.update_by_key(bookings, key, [("start", .Text("3pm"))]) else { assert false; return }
        assert row.get("start").get()?.as_str() == .Some("3pm")
        assert db.delete_by_key(bookings, key) is .Ok(true)
        assert db.delete_by_key(bookings, key) is .Ok(false)
        assert db.update_by_key(bookings, key, [("start", .Text("4pm"))]).is_err()
        let .Ok(.Some(other)) = db.one("SELECT room, start FROM bookings", []) else { assert false; return }
        assert other.values[0].as_str() == .Some("East") && other.values[1].as_str() == .Some("10am")
    }
}
```

## Create a row

`db.create(table, values)` binds up to 128 distinct fields. Omitted columns take their SQLite defaults. An empty list requests `DEFAULT VALUES`. An explicit `.Null` binds SQL null. With an `INTEGER PRIMARY KEY`, SQLite can generate the key when you omit it or supply `.Null`. Read it from the returned row with `row.get("id")`. A declared primary key with one to 128 columns is required. If any key part is null after insertion, Plasma rolls back the statement and its triggers.

A constraint failure or an ignored insert with no returned row gives an error. If you need a conditional upsert, write the conditions in a [bound SQL statement](PACKAGES.md#statement-results).

## Change or remove a row

For a one-column key, use `.Scalar(.Int(42))`, `.Scalar(.Text("east"))` or `.Named([("id", .Int(42))])`. Use exact column names from [schema inspection](SCHEMA.md). Every primary key column must appear exactly once. You can supply named fields in any order. A key can contain up to 128 columns. Nulls are refused because some SQLite primary keys allow several rows with null keys.

An update takes one to 128 distinct non-key fields. Use `.Null` to clear a nullable field. Omitted fields keep their values. The helper returns the row produced by `UPDATE … RETURNING *`, even if the supplied value was unchanged. A missing row gives `.Err("No row updated for primary key")`. A delete returns `.Ok(true)` for one direct deletion and `.Ok(false)` for no direct deletion.

Choose tables and allowed fields in your application. Check the caller’s permissions first. A primary key identifies the row. It cannot establish permission or detect an edit by another caller. For conditional writes use [a bound statement](PACKAGES.md#statement-results) with every required condition and check the affected count, or use [document revisions](REVISIONS.md).

## What is committed

The [implementation](sqlite/key_writes.blood) checks that the main table’s inspected columns, indexes and foreign keys still match. It quotes catalogue identifiers and binds all values. Inspect again after a migration. This comparison cannot distinguish two tables with identical metadata or detect every change to a trigger, collation or check constraint.

A top-level write uses an immediate transaction. Inside a Plasma transaction the helper uses a savepoint. A failed readback, an ambiguous result or a failed commit returns an error. The [native tests](sqlite/key_writes_tests.blood) cover invalid UTF-8 on readback, rollback, deferred references, stale tables and the difference between column and primary key collations. The outer transaction can still roll back a successful nested result.

The returned row from `INSERT … RETURNING *` or `UPDATE … RETURNING *` describes the statement before `AFTER` triggers. For example, a trigger can move a booking to a new key or remove it after that row was produced. Use [a fresh lookup](LOOKUP.md) if you need to check the resulting state. Triggers and foreign key actions can affect other rows. Set `foreign_keys: true` in `Database.open_with` to enable SQLite reference checks on that connection.

## Choose the key rules

The examples use `TableMode.Guarded`. Leave this default in place when your operation depends on exactly one complete key. For applications migrating the table API, pass `.Remix35` as the final argument to `db.find`, `db.create`, `db.create_many`, `db.update_by_key` or `db.delete_by_key`. The mode applies to that call alone.

- Supply binary keys by name. An unnamed byte array is interpreted as a record missing the required field. A top-level null lookup still returns no row.
- Only declared key fields constrain a change. Other fields in a key object are ignored. Do not put tenancy or permission checks there. Key changes are allowed. A null key component uses `IS NULL`, which can match several rows in an ordinary SQLite table. All matches change, with the first returned for an update and a boolean for deletion.
- Inserts can return unkeyed rows and null keys. If a trigger ignores an insert, its preceding work can commit. A single insert then reports a missing result. A batch returns the rows that actually reached `RETURNING`. Use an outer transaction if you want to reject a short result and roll back its effects.

Both modes recheck the table inside the write transaction. The [comparison](tests/key_writes.py) exercises all 86 cases in both modes with independent SQL readback.

## Comparison scope

The [generated project comparison](tests/key_writes.py) calls Remix 3.5.0 with its pinned SQLite adapter. It compares the returned row or deletion result and checks each file after every operation against independent SQL. The cases include composite keys, Unicode, binary data, missing rows, constraints and triggers that move or remove the target.

For `db.create(table, values, { returnRow: true })` it covers 34 shared cases including 15 refusals. Four further cases check intentional differences. Plasma rolls back an omitted or explicitly null text key if it stays null. It rejects tables without a declared primary key even when they have an `id` column. A `BEFORE INSERT` trigger can log an attempt and then ignore the insert. Both helpers report the missing row. Plasma rolls back the log entry together with the ignored insert, while the pinned adapter leaves it in the file.

For `db.update` and `db.delete` the comparison covers 41 shared cases including 15 refusals and checks seven differences separately.

Plasma rejects extra key fields and changes to the key itself. The pinned implementation ignores extra key fields and allows key changes. Plasma refuses null keys and accepts scalar blobs. The reference can target a null key and interprets a bare `Uint8Array` as a key object. Use a named blob for both. The comparison keeps these differences separate. Plasma uses `INSERT OR ABORT` and `UPDATE OR ABORT` to prevent a uniqueness conflict silently replacing another row. The pinned Blood writer refuses a table declared with `UNIQUE ON CONFLICT REPLACE` before any edits can run.

These helpers require declared primary keys. They cover single-row operations in the main database. See [batch inserts](CREATE-MANY.md) for `db.create_many` and [filtered writes](FILTERED-WRITES.md) for updates and deletions across a group. Application hooks, automatic timestamps, column conversion and loading related rows with an edit remain outside this comparison. Run `python3 tests/key_writes.py` after [setting up the CLI and reference packages](CONTRIBUTING.md).
