# Filter SQLite rows by range, membership and pattern

Suppose an editor shows the next few cards in a project. It needs the first two matching cards and the total number left to review. Put both the project filter and the review criteria on one [ordered page](FIND-MANY.md).

Run `plasma new board --sqlite`. Save this as `app/guide_tests.blood` and run `plasma test` in the project.

```blood
namespace app

test "count the matching cards and open the first page" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let schema = "CREATE TABLE cards(id INTEGER PRIMARY KEY, project TEXT, state TEXT, points INT)"
        let seed = """
        INSERT INTO cards VALUES
          (1,'A','open',2), (2,'A','open',5), (3,'B','open',4),
          (4,'A','done',3), (5,'A','review',4), (6,'A','open',8)
        """
        assert db.execute(schema, []).is_ok() && db.execute(seed, []).is_ok()
        let .Ok(.Some(cards)) = db.inspect_table("cards") else { assert false; return }
        let page = plasma.sqlite.FindMany {
            filter: [("project", .Text("A"))],
            predicates: [
                ("state", .InList([.Text("open"), .Text("review")])),
                ("points", .Between(.Int(2), .Int(5))),
            ],
            order_by: [("points", .Desc), ("id", .Asc)],
            select: .Columns(["id"]), limit: 2,
        }
        assert db.count(cards, page.filter, page.predicates) is .Ok(3)
        assert db.exists(cards, page.filter, page.predicates) is .Ok(true)
        let .Ok(rows) = db.find_many(cards, page) else { assert false; return }
        assert rows.len() == 2
        assert rows[0].values[0].as_i64() == .Some(2)
        assert rows[1].values[0].as_i64() == .Some(5)
    }
}
```

Plasma combines the top-level fields with `AND`. Use `filter` for one equality per field and `predicates` for comparisons. A predicate may refer to a field more than once. For example, `[("points", .Gte(.Int(2))), ("points", .Lt(.Int(5)))]` excludes five. `Between` includes both endpoints.

Pass both vectors to [`count` and `exists`](COUNTS.md) so that the total and page use the same criteria. Both arguments default to empty. Use `db.count(cards, [], page.predicates)` when there are only comparisons. These totals ignore page limits and offsets. Use a [transaction](PACKAGES.md#statement-results) when the reads must share a snapshot. A [relation](RELATIONS.md) filters its target before it takes a page for each parent.

## Compare values

Each entry pairs an exact [catalogue column name](SCHEMA.md) with a `plasma.sqlite.Predicate`. The builder quotes the name and binds the operands. A field may be omitted from the [selected columns](PROJECTION.md).

| Comparison | Meaning |
| --- | --- |
| `.Eq(value)`, `.Ne(value)` | Equal or unequal. With `.Null` these test for a missing or a present value. |
| `.IsNull`, `.NotNull` | Explicit tests for a missing or a present value. Empty text is present. |
| `.Gt(value)`, `.Gte(value)`, `.Lt(value)`, `.Lte(value)` | Greater, at least, less, at most. |
| `.Between(low, high)` | Both inclusive comparisons must hold. |
| `.InList(values)`, `.NotInList(values)` | SQLite set membership. An empty set gives no matches for `InList` and every row for `NotInList`. |
| `.Like(pattern)`, `.ILike(pattern)` | SQL `LIKE` with a text pattern. The latter applies SQLite’s `lower` to both sides. |

SQLite keeps rows where the condition is true. An unknown result, such as comparing a score to a null bound, excludes the row. In particular, `.NotInList([.Int(3), .Null])` matches no rows. In a pattern, `%` matches any sequence and `_` matches one character. Case handling follows SQLite. The operators provide no Unicode case folding of their own.

Use up to 128 entries in `predicates` and 1,000 operands across those entries. Both endpoints of a range count. Each member of a list counts, including duplicates and nulls. The zero-argument null tests add no operands. These budgets include the leaves of the optional condition tree. The existing equality, row and relation limits still apply separately.

## Comparison scope

After [building the CLI and installing the pinned dependencies](CONTRIBUTING.md), run `python3 -B tests/predicates.py`. The [test](tests/predicates.py) compares a [generated native app](tests/predicates.blood.in) with [the public operators](framework/parity/blood-predicates.mjs) in Remix 3.5.0. Each request checks ordered identifiers, the total, existence and a `hasMany` page for each of four parents.

The driver checks 417 requests in three groups.

- The 70 fixed requests include seven rejected column references and five reads after edits and reopening.
- The 305 generated requests use a fixed seed and derive expected identifiers independently through Python’s SQLite driver. In the Python 3.14.11 replay, two queries recurred after other reads.
- The 42 wide-table requests combine up to 512 distinct equality fields with up to 128 comparisons.

That replay covered 415 distinct combinations of query and fixture. Six differences are checked separately for qualified names, repeated equality filters and the native budgets. Plasma treats a column name literally. With a column named `due.day`, Plasma binds that exact column and Remix expects a qualifier. With an ordinary `team` column, Remix accepts `cards.team` and Plasma requires `team`.

## Combine alternatives

Set `page.condition` to `.Some(.Or([.Test("state", .Eq(.Text("open"))), .Columns("points", .Gt, "estimate")]))` to select open cards and any others that exceeded their estimate. Both columns must belong to the inspected table. A `.Test` always binds its value, even when that text looks like a column. `.Columns` takes two column names and one of `.Eq`, `.Ne`, `.Gt`, `.Gte`, `.Lt` and `.Lte`.

Use `.And` and `.Or` recursively. An empty conjunction matches all rows. An empty disjunction matches none. `Condition.equalities(fields)` constructs an ordered conjunction and supports repeated fields. Use an exact plain name or qualify with the current table, as in `cards.team`. Use the original predicate vector for a literal dot inside a column name. `tree.columns()` lists the fields in operand order, retaining duplicates. Each tree can contain 256 nodes with at most 32 nested groups.

Pass `page.condition` after the two vectors to `count` and `exists`. Relation pages apply it before pagination. For changes use `WriteScope.condition` with the same tree. The write guard refuses an unrestricted group, including an alternative that matches every row by construction. Include your application's ownership filter separately when restricting access.

Use `Value.boolean` for SQLite integers, `Value.json` for JSON columns and `Value.timestamp` for UTC text with millisecond precision. A null JSON operand binds SQL NULL. Whole seconds omit the fraction. The corresponding `as_boolean`, `as_json` and `as_timestamp` readers preserve legacy JSON text and recognise only timestamps that round-trip exactly. See [the generated consumer](tests/logical_filters.blood.in).

Run `python3 -B tests/logical_filters.py` for 315 nested and scalar cases including 205 writes. Independent SQLite files exercise the same operators with named column references, JSON object and list values, booleans, dates, byte arrays, empty groups, rejected columns and combinations of all operators.
