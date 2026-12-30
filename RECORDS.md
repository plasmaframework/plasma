# SQLite table hooks

Use `db.records(table, query, options)` to run synchronous hooks around a table operation. Inspect the table once and supply a `RecordQuery` for each call. This is the opt-in query API. The [guarded single-key helpers](KEY-WRITES.md) keep their own rules for primary keys.

```blood
fn save_heading(mut db: plasma.sqlite.Database, table: plasma.sqlite.TableInfo, title: str)
    -> Result<plasma.sqlite.RecordResult, str> needs { std.sys.Fs, std.sys.Clock } {
    let query = plasma.sqlite.RecordQuery.Insert([("title", .Text(title.clone()))])
    let options = plasma.sqlite.RecordOptions { returning: .Some(.All) }
    db.records(table, query, options) { mut event =>
        if event.phase == .BeforeWrite {
            let value = event.value[0].1.as_str() ?? ""
            event.value[0].1 = .Text(value.trim().clone())
        }
        if event.phase == .Validate && event.value[0].1.as_str() == .Some("") {
            return .Err("Supply a title")
        }
        .Ok(())
    }
}
```

Use this callback for the single title insert shown. A general hook should locate fields by name and allow for partial updates.

| Query | Callback order |
| --- | --- |
| `.Read(page)` | `.AfterRead` on each row |
| `.Insert(values)` and `.Upsert` | `.BeforeWrite`, `.Validate`, then `.AfterRead` on a returned row, then `.AfterWrite` |
| `.InsertMany(rows)` and `.Update` | `.BeforeWrite` and `.Validate` for each input, then `.AfterWrite` once, then `.AfterRead` for each returned row |
| `.Delete(scope)` | `.BeforeDelete`, `.AfterDelete`, then `.AfterRead` for each returned row |

Only the value phases can change fields. A validation failure prevents the write. A later callback error stops subsequent hooks. **Wrap the whole call in `db.transaction` when a post-write error must undo the change.** Outside an enclosing transaction the SQL has already committed by then. Keep external side effects separate from database rollback.

`.Upsert` takes `values`, `conflict` and `update`. Omit the conflict field list with `.None` to use the inspected primary key. With `update: .None` a conflict uses the prepared insert values. Supply `.Some(changes)` to validate a second set of fields under the same create operation. An empty update with no timestamps uses `DO NOTHING`.

Enable timestamps with `timestamps: .Some(plasma.sqlite.RecordTimes {})`. The adapter fills missing `created_at` and `updated_at` fields on insert and only the latter on update. Explicit nulls survive. Set `touch: false` to skip filling fields or give the clock an explicit `now` value. The default uses SQLite UTC timestamp text.

The default write result contains a count and optional insert identity. Pass `returning: .Some(.All)` or a [projection](PROJECTION.md) for rows. A single primary key supplies the identity from the last returned row when selected. Without returning, the adapter uses SQLite's last inserted row ID. A key omitted from the projection stays absent. Updates and deletes require a [bounded scope](FILTERED-WRITES.md). A delete hook cannot change that scope.

The [differential check](tests/records.py) compares callback order, transformed fields, failures and stored rows on separate SQLite files. The [native tests](sqlite/records_tests.blood) also cover invalid callback fields, rollback and unchanged delete predicates.
