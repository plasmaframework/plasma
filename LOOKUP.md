# Find a row by primary key

A journal can have one entry per workspace and day. Use both values in the key so two workspaces can write about the same day. Build the lookup once after [inspecting the table](SCHEMA.md). Reuse it for subsequent reads.

Create a project with `plasma new journal --sqlite`. Save this test in `app/guide_tests.blood` and run `plasma test`.

```blood
namespace app

test "read one workspace's journal" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let create = "CREATE TABLE notes(day TEXT, space TEXT, body TEXT, PRIMARY KEY(space,day)) WITHOUT ROWID"
        assert db.execute(create, []).is_ok()
        assert db.execute("INSERT INTO notes VALUES('Sat','West','sun'),('Sat','East','rain')", []).is_ok()
        let .Ok(.Some(table)) = db.inspect_table("notes") else { assert false; return }
        let .Ok(lookup) = table.lookup() else { assert false; return }
        let key = plasma.sqlite.Key.Named([("day", .Text("Sat")), ("space", .Text("East"))])
        let .Ok(.Some(note)) = db.find(lookup, key) else { assert false; return }
        assert note.get("body").get()?.as_str() == .Some("rain")
        assert db.find(lookup, .Named([("day", .Text("Sat"))])).is_err()
    }
}
```

## Choose the key

For a single key column, use `db.find(lookup, .Scalar(.Int(42)))` or `db.find(lookup, .Scalar(.Text(day)))`. A scalar null returns `.Ok(.None)`. A named null, such as `.Named([("day", .Null)])`, searches for SQL NULL. SQLite permits nullable primary keys in some rowid tables. Prefer non-null keys for a unique match.

For a composite key use `.Named`. Names must match exactly. Each required field must appear once. Field order is flexible. Additional fields are ignored, so **never use an extra field as an access check**. Verify the caller’s access before reading a workspace.

For a binary key, use `.Named([("token", .Blob([0, 255]))])` to match Remix `db.find(table, { token: bytes })`. Both drivers distinguish an empty blob from a missing row. Plasma also accepts `.Scalar(.Blob([0, 255]))`. Remix treats a bare `Uint8Array` as a key object and reports a missing `token` field, even when those bytes match a row.

Use [`table.projected_lookup`](PROJECTION.md) to choose or rename result fields while keeping the same key. A match returns `.Ok(.Some(row))`. Use `row.get(name)` or read `row.columns` and `row.values` in order. A missing row returns `.Ok(.None)`. Declaration, binding and database errors return `.Err`. A lookup reads the caller’s current transaction. It retains the query and key names without storing row data or a database handle. Rebuild it after changing the table or primary key.

Use the optional [table mode](KEY-WRITES.md#choose-the-key-rules) to follow the pinned driver's key and returned-row conventions. The comparison below describes the guarded default.

## Comparison scope

The [generated project comparison](tests/lookup.py) uses the public Remix 3.5.0 `db.find(table, key)` with the pinned SQLite adapter. It checks integer, text, named binary and composite keys, quoted identifiers, nulls, extra and missing fields, edits and deletion after reopening. Two scalar blob requests check the difference separately for a hit and a miss. Run `python3 tests/lookup.py` after [building the CLI and installing the comparison packages](CONTRIBUTING.md).

Plasma needs a declared SQLite primary key with named columns. Remix can infer a key from an `id` field in a table declaration. Plasma reads the main schema, treats dots in an identifier literally and rejects repeated key fields. Results use native SQLite storage classes. This helper does not load relations or run column conversions or model hooks. For a join or a broader filter, use [bound SQL](PACKAGES.md#statement-results).
