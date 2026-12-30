# Read selected columns from SQLite

An inbox needs subjects for its list and a heading for an individual message. Ask SQLite for those fields and leave the body unread.

Start with `plasma new summary --sqlite`. Save this example in `app/guide_tests.blood` and run `plasma test`.

```blood
namespace app

test "read the inbox and one message heading" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let create = "CREATE TABLE mail(id INTEGER PRIMARY KEY, subject TEXT, body TEXT, opened TEXT)"
        let seed = "INSERT INTO mail VALUES(1,'First','Long text',NULL),(2,'Read','More text','Mon')"
        assert db.execute(create, []).is_ok() && db.execute(seed, []).is_ok()
        let .Ok(.Some(table)) = db.inspect_table("mail") else { assert false; return }
        let page = plasma.sqlite.FindMany {
            select: .Columns(["subject"]),
            filter: [("opened", .Null)],
            order_by: [("id", .Desc)],
            limit: 10,
        }
        let .Ok(rows) = db.find_many(table, page) else { assert false; return }
        assert rows.len() == 1 && rows[0].columns.len() == 1
        assert rows[0].columns[0] == "subject" && rows[0].get("body").is_none()
        let .Ok(lookup) = table.projected_lookup(.Aliases([("heading", "subject")])) else {
            assert false
            return
        }
        let .Ok(.Some(row)) = db.find(lookup, .Scalar(.Int(2))) else { assert false; return }
        assert row.columns[0] == "heading" && row.values[0].as_str() == .Some("Read")
        assert row.get("subject").is_none() && row.get("id").is_none()
    }
}
```

## Choose the result

* `.All` keeps the original behaviour of [ordered lists](FIND-MANY.md) and [primary-key lookups](LOOKUP.md). Omitting `select` or using `table.lookup()` also reads all columns.
* `.Columns(["id", "subject"])` returns the requested columns in order.
* `.Aliases([("heading", "subject")])` takes pairs of output name and source column. You can read the same column under several distinct names.

Only the selected fields enter the result. A selected SQL NULL is `.Null`. A missing name gives `.None` from `row.get`. Values retain their SQLite storage classes. Filters, sorting and key lookup use source columns even when the result omits or renames them. Reuse the lookup between reads and rebuild it after a schema change.

## Scope and limits

Use 1 to 128 explicit fields with exact visible names from the [inspected main table](SCHEMA.md). Plasma quotes each identifier and treats a dot as part of its name. Output names must be non-empty, unique and free of NUL. Choose the permitted fields in your application. A valid column name alone grants no access. The existing one-row lookup and 1,000-row page limits still apply. Neither bounds the byte size of a value.

After [building the CLI and installing the comparison packages](CONTRIBUTING.md), run `python3 tests/projection.py`. The [locked driver](framework/parity/blood-projection.mjs) uses Remix 3.5.0 `db.query(table).select(...columns)` or `.select({ alias: column })` followed by `.find(key)` or an ordered, bounded `.all()`. Both reject empty selections and unknown columns, even for empty results. Plasma returns a validation error before issuing SQL. The locked SQLite driver reports a SQL error.

The cap applies only to explicit Plasma projections. These checks cover one table, literal columns and aliases. For joins, expressions or aggregates, use [bound SQL](PACKAGES.md#statement-results).

The guarded comparison records six differences separately.

| Request | Plasma | Locked Remix SQLite driver |
| --- | --- | --- |
| Select `id` twice | Rejects the repeated output name | Returns one property |
| Select `ID` when the declared name is `id` | Requires the exact spelling | Returns the value under `ID` |
| Give `id` an empty alias | Rejects the alias | Returns an empty property name |
| Rename the title to `id` and sort by `id` | Sorts by the source key | Sorts by the aliased title |
| Pass a scalar null for a nullable single key with a matching NULL row | Returns no row | `query.select(...).find(null)` returns that row |
| Pass a scalar null for a composite key | Returns no row | `query.select(...).find(null)` requires a key object and throws |

Prefer aliases that do not shadow sort keys. The guarded API treats a scalar null as a miss with or without a projection, as Remix `db.find` does. To search for SQL NULL, supply a [named key](LOOKUP.md) such as `.Named([("day", .Null)])`.

## Opt-in query compatibility

Call `db.find_many(table, page, .Remix35)` or build a lookup with `table.projected_lookup(selection, .Remix35)` and pass it to `db.find`. These calls follow the right-hand column above. They accept the current table name as a qualifier and use SQLite's ASCII case rules. Duplicate aliases use the last value. Array-index property names appear first in numeric order. Other property names retain their first position. A matching alias takes precedence over a bare source name in the sort order.

The lookup remembers the query mode. `db.find` with an ordinary `table.lookup()` still treats a null scalar as a miss, including in `.Remix35` mode. This mirrors the distinction between the two public terminals. The [generated consumer](tests/projection.py) checks 41 queries against the pinned package and replays the six guarded differences independently.
