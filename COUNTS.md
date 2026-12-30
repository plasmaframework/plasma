# Count matching rows in SQLite

Use `db.count(table, filter)` to show a total beside a page of results. If the interface only needs to show an unread indicator, `db.exists(table, filter)` asks for one match. Both run a single statement. Neither loads a list of messages.

Start with `plasma new inbox --sqlite`. Save the example in `app/guide_tests.blood` and run `plasma test`.

```blood
namespace app

test "show the unread count above one page of messages" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE mail(id INTEGER PRIMARY KEY, team TEXT, opened TEXT)", []).is_ok()
        assert db.execute("INSERT INTO mail VALUES(1,'East',NULL),(2,'East',NULL),(3,'West','Mon')", []).is_ok()
        let .Ok(.Some(mail)) = db.inspect_table("mail") else { assert false; return }
        let page = plasma.sqlite.FindMany {
            filter: [("team", .Text("East")), ("opened", .Null)],
            order_by: [("id", .Desc)], limit: 1,
        }
        assert db.count(mail) is .Ok(3)
        assert db.count(mail, page.filter) is .Ok(2)
        let .Ok(rows) = db.find_many(mail, page) else { assert false; return }
        assert rows.len() == 1 && rows[0].values[0].as_i64() == .Some(2)
        assert db.exists(mail, [("team", .Text("West")), ("opened", .Null)]) is .Ok(false)
    }
}
```

## Choose the filter

Use a [table inspected from the main schema](SCHEMA.md). For an [ordered page](FIND-MANY.md) call `db.count(table, page.filter, page.predicates, page.condition)` or `db.exists(table, page.filter, page.predicates, page.condition)`. Omit all three filter arguments to include every row. Use one equality per field in `filter`. [`predicates`](PREDICATES.md) can combine multiple comparisons on the same field.

Plasma requires exact column names. It binds each value and combines the conditions with `AND`. An equality with a null value tests `IS NULL`. Equality uses the column’s SQLite affinity and collation.

`count` returns `Result<i64, str>`. The total includes rows whose fields are null and can exceed the page limit. `exists` returns `Result<bool, str>` and selects a constant with `LIMIT 1`. No matches give zero and false respectively. Both propagate a failed query, including a missing table. Inspect the table again after a schema change.

If a page and its total must agree while other connections make edits, read them in one [transaction](PACKAGES.md#statement-results). A count may still scan many rows. Check query costs on representative data.

## Comparison scope

After [building the CLI and installing the locked development packages](CONTRIBUTING.md), run `python3 tests/counts.py`. The [Remix 3.5.0 driver](framework/parity/blood-counts.mjs) uses `db.query(table)` with equality filters followed by `count()` and `exists()`. The [generated application](tests/counts.blood.in) submits both operations separately. The cases include an empty table, all five SQLite storage classes, a case-insensitive collation, quoted names, rejected predicates and reads after edits and reopening.

Remix counts the filtered rows for both operations. It ignores paging, selection and ordering for these terminals. In Plasma, pass the conditions independently of the page bounds. The comparison checks three differences separately. Remix accepts a table-qualified field and allows repeated filters in chained `where` calls. Plasma uses literal catalogue names and rejects repeated fields within `filter`. Joins, grouping, arbitrary predicates, column conversions and model hooks remain outside this comparison.
