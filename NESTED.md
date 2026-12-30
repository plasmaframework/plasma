# Read two levels of SQLite relations

Show the two newest cards for each team and the latest reply on each card. A team without cards keeps its place. A card without a reply still appears.

Create a project with `plasma new boards --sqlite`. Put this example in `app/guide_tests.blood` and run `plasma test` in the project directory.

```blood
namespace app

test "nested inbox shows a card even when nobody replied" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE teams(id INTEGER PRIMARY KEY)", []).is_ok()
        assert db.execute("CREATE TABLE cards(id INTEGER PRIMARY KEY, team INTEGER)", []).is_ok()
        assert db.execute("CREATE TABLE replies(id INTEGER PRIMARY KEY, card INTEGER, body TEXT)", []).is_ok()
        assert db.execute("INSERT INTO teams VALUES(1),(2)", []).is_ok()
        assert db.execute("INSERT INTO cards VALUES(10,1),(11,1),(12,1)", []).is_ok()
        assert db.execute("INSERT INTO replies VALUES(1,11,'Started'),(2,11,'Done')", []).is_ok()

        let .Ok(.Some(teams)) = db.inspect_table("teams") else { assert false; return }
        let .Ok(.Some(cards)) = db.inspect_table("cards") else { assert false; return }
        let .Ok(.Some(replies)) = db.inspect_table("replies") else { assert false; return }
        let newest = plasma.sqlite.Relation {
            kind: .HasMany, foreign_key: "team", target_key: "id",
            page: plasma.sqlite.FindMany { order_by: [("id", .Desc)], limit: 2 },
        }
        let latest = plasma.sqlite.Relation {
            kind: .HasOne, foreign_key: "card", target_key: "id",
            page: plasma.sqlite.FindMany { order_by: [("id", .Desc)], select: .Columns(["body"]) },
        }
        let result = db.transaction() { mut tx =>
            let rows = tx.find_many(teams, plasma.sqlite.FindMany { order_by: [("id", .Asc)] })?
            tx.related_nested(teams, rows, cards, newest, replies, latest)
        }
        let .Ok(groups) = result else { assert false; return }
        assert groups.len() == 2 && groups[1].is_empty()
        assert groups[0].len() == 2
        assert groups[0][0].row.values[0].as_i64() == .Some(12)
        assert groups[0][0].related.is_empty()
        assert groups[0][1].related[0].values[0].as_str() == .Some("Done")
    }
}
```

## Follow each group

Call `db.related_nested(source, rows, middle, outer, target, inner)`. Supply two [direct relations](RELATIONS.md). Each one has its own [filter, order, offset and limit](FIND-MANY.md). Use a unique final sort key for stable pages. Use a [transaction](PACKAGES.md#statement-results) around the source read and both links to see one database snapshot.

The returned vector has one group per input row in the same order, including repeated keys. Each `NestedRow` in a group has a `row` from the middle table and a `related` vector of rows from the last table. A `.HasOne` or `.BelongsTo` group holds zero or one row. A `.HasMany` group holds up to the requested page size. A table can have a column called `related` because the columns stay inside the row.

The first lookup selects a page per source key. The second lookup uses just those middle rows. Plasma makes at most two additional SELECTs, independent of the number of source rows. Keep the source key with its original name and value in your input rows. A [projection](PROJECTION.md) on the middle table must keep the key for the inner relation unchanged. The final projection can omit either key.

## Check the limits

- Supply at most 1,000 source rows. Choose the first page size so the combined middle groups contain at most 1,000 rows.
- The middle and final groups share a limit of 10,000 returned rows. Together their field names, text and blobs can occupy up to 16 MiB. Each occurrence of a repeated group counts.
- A failed lookup returns an error for the entire read. Use a smaller or more selective page to recover from a limit error.

## Compare against Remix

After [preparing the CLI and reference packages](CONTRIBUTING.md), run `python3 tests/nested.py`. The [locked development driver](framework/parity/blood-related-nested.mjs) uses nested `.with()` calls. The [consumer](tests/nested.blood.in) maps a single-valued group to an object or null for comparison. An independent model filters and sorts rows one parent at a time.

The 59 matching cases cover all nine pairs of relationship kinds, ties, nulls, mixed-case text keys, duplicate parents, missing rows, root projections, pagination, nine refusals and four reads after edits and reopening. The test records eight differences separately. Plasma validates the inner fields even on empty inputs, requires a selected source key and caps page sizes at 1,000. The pinned adapter can skip invalid modifiers when it has no parent rows, return empty groups on an omitted key or accept a larger limit.

Remix loads descendants before slicing the parent page. Plasma limits the first read in SQLite. If no parent rows remain, Plasma can skip the second SELECT, so a database error on a discarded row might only surface in Remix. The [native checks](sqlite/nested_tests.blood) also cover projections on the related rows, shared limits, an invalid text value, a stale table description and rollback within a transaction.

This operation follows two direct links. For a join table use [a through relation](THROUGH.md). Sibling collections and deeper graphs need separate queries.
