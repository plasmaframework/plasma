# Read an ordered page from SQLite

An inbox may contain several unread entries with the same priority. Sort by priority and then by a unique key so that tied rows keep the same order between pages.

Start with `plasma new inbox --sqlite`. Save this example in `app/guide_tests.blood` and run `plasma test`.

```blood
namespace app

test "read two pages of unread mail" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let create = "CREATE TABLE mail(id INTEGER PRIMARY KEY, team TEXT, priority INT, opened TEXT)"
        let seed = "INSERT INTO mail VALUES(3,'East',5,NULL),(1,'East',5,NULL),(2,'East',8,'Mon'),(4,'West',8,NULL)"
        assert db.execute(create, []).is_ok() && db.execute(seed, []).is_ok()
        let .Ok(.Some(table)) = db.inspect_table("mail") else { assert false; return }
        let page = plasma.sqlite.FindMany {
            filter: [("team", .Text("East")), ("opened", .Null)],
            order_by: [("priority", .Desc), ("id", .Asc)],
            limit: 1,
        }
        let .Ok(first) = db.find_many(table, page) else { assert false; return }
        assert first.len() == 1 && first[0].values[0].as_i64() == .Some(1)
        page.offset = 1
        let .Ok(second) = db.find_many(table, page) else { assert false; return }
        assert second.len() == 1 && second[0].values[0].as_i64() == .Some(3)
    }
}
```

## Choose the filters and order

Reuse the [inspected table](SCHEMA.md) for each read. Inspect it again after a schema change. `db.find_many(table, page)` returns `Result<Vec<Row>, str>`. By default, a successful read returns every column in SQLite’s result order. Use [`select`](PROJECTION.md) to choose or rename fields. No matches produce an empty list. Use [bound SQL](PACKAGES.md#statement-results) for a join or a custom condition.

* `filter` defaults to empty. Each pair adds an equality condition. All conditions must hold. `.Null` matches SQL NULL, which differs from empty text. Use each field once in this vector.
* [`predicates`](PREDICATES.md) adds comparisons such as `.Gte(.Int(2))` and `.InList([.Text("open"), .Text("review")])`. Several may refer to the same field.
* `order_by` requires at least one field. Use `.Asc` or `.Desc` for each. `plasma.sqlite.SortDirection.parse(value)` also accepts `asc` and `desc` in any ASCII case.
* `limit` defaults to 200. It accepts zero through 1,000 rows. `offset` starts at zero and must fit in a signed SQLite integer. A row limit does not bound the size of an individual record.
* Use exact, visible column names from the main schema. A dot is part of the identifier. Unknown names and repeated fields in `filter` fail. The helper quotes names and binds the values, limit and offset.

To [count the matches](COUNTS.md) across all pages, call `db.count(table, page.filter, page.predicates, page.condition)`. Use `db.exists(table, page.filter, page.predicates, page.condition)` to test for a match.

The list reader uses Blood’s typed query for the generated `SELECT`. Each page owns its column names, text and binary values. A decoding error anywhere in a page rejects the entire result. Closing the database leaves earlier pages usable.

When concurrent edits could move rows between pages, read related pages inside one [transaction](PACKAGES.md#statement-results). For large offsets consider a cursor over a stable key.

## Comparison scope

After [building the CLI and installing the locked development packages](CONTRIBUTING.md), run `python3 tests/find_many.py`. The [reference driver](framework/parity/blood-find-many.mjs) uses the public Remix 3.5.0 `db.findMany` API with object equality filters, one or more sort keys, a limit and an offset. The generated app and reference read the same disposable database before and after edits. The test checks each returned field and its row order, empty pages, unknown columns and invalid directions.

Plasma requires explicit ordering and enforces its own page size and identifier rules. These checks cover single-table reads with native SQLite values. They exclude unbounded lists, relation loading, model hooks, column conversions, arbitrary predicates and qualified column paths.
