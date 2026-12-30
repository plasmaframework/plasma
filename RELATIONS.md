# Read direct SQLite relations

An inbox shows the newest unread message for each team. A team without unread mail still has a place in the list. Order the teams first, then give each team its own page of messages.

Start with `plasma new inbox --sqlite`. Save the example in `app/guide_tests.blood` and run `plasma test`.

```blood
namespace app

test "read the latest unread message for each team" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE teams(id INTEGER PRIMARY KEY, label TEXT)", []).is_ok()
        assert db.execute("CREATE TABLE mail(id INTEGER PRIMARY KEY, team_id INTEGER, opened TEXT)", []).is_ok()
        assert db.execute("INSERT INTO teams VALUES(1,'East'),(2,'West'),(3,'North')", []).is_ok()
        assert db.execute("INSERT INTO mail VALUES(1,1,NULL),(2,1,NULL),(3,2,NULL),(4,1,'Mon')", []).is_ok()
        let .Ok(.Some(teams)) = db.inspect_table("teams") else { assert false; return }
        let .Ok(.Some(mail)) = db.inspect_table("mail") else { assert false; return }
        let .Ok(rows) = db.find_many(teams, plasma.sqlite.FindMany {
            order_by: [("id", .Asc)], limit: 3,
        }) else { assert false; return }
        let relation = plasma.sqlite.Relation {
            kind: .HasMany, foreign_key: "team_id", target_key: "id",
            page: plasma.sqlite.FindMany {
                filter: [("opened", .Null)], order_by: [("id", .Desc)], limit: 1,
            },
        }
        let .Ok(groups) = db.related(teams, rows, mail, relation) else { assert false; return }
        assert groups.len() == 3
        assert groups[0].len() == 1 && groups[0][0].values[0].as_i64() == .Some(2)
        assert groups[1].len() == 1 && groups[1][0].values[0].as_i64() == .Some(3)
        assert groups[2].is_empty()
    }
}
```

## Match each group to its source

Use `db.related(source, rows, target, relation)` after [reading the source rows](FIND-MANY.md). It returns one group of matching target rows for each source row in the original order. Repeated keys keep their positions. A NULL key or an absent match yields an empty group.

| Kind | Key on the source | Key on the target | Result in each group |
| --- | --- | --- | --- |
| `.HasMany` | `target_key` | `foreign_key` | A page of rows |
| `.HasOne` | `target_key` | `foreign_key` | The first row of the page, if present |
| `.BelongsTo` | `foreign_key` | `target_key` | The first row of the page, if present |

Use exact [catalogue names](SCHEMA.md). Preserve the source key with its original name and value in each source row. `.HasOne` returns the first match after filtering, ordering and pagination. It leaves uniqueness enforcement to the table definition. Use the same integer or text type on both sides. Supply a stable target order with a unique final field. Each group applies the target filter, [predicates](PREDICATES.md) and order before its own offset and limit. The default page size is 200 per key. Request later pages explicitly. If writes could change the data between these two reads, run them in a single [transaction](PACKAGES.md#statement-results).

Plasma reads all matches with a single statement. It groups matching rows by source position and keeps repeated source keys in the original order. With a single key, even across repeated source positions, it orders and pages the matching rows directly. For short pages with several indexed integer keys, Plasma can combine a bounded query for each key into one statement, then rank the selected rows together within each key. Other multi-key reads number the filtered rows within each key and apply the page bounds independently. Complete integer intervals can use two bound endpoints. A gap keeps the exact key list.

Plasma checks the storage class of each candidate before ranking the matches. For a page of only integers or only text, the key alone identifies the group. A mixed page groups by storage class as well as key. Plasma compares text keys byte for byte even when the table uses `NOCASE`. This keeps unrelated values out of the result before decoding and counting rows. An integer and its text spelling belong to different groups. A source row with an absent or duplicate key column, a blob or a real number fails the read.

The connection can reuse its single prepared read statement for a parameterised relation query up to 4,096 bytes. A different query can replace it. Plasma binds the fresh keys and page bounds each time, reads to completion and clears the bindings. It discards the statement on a failure. Reuse keeps no result rows. Larger queries close after a single use.

A complete index beginning with the link column can make a short page cheaper. For example, an index on `(team_id, opened, id DESC)` supports the membership, filter and order in the example. Plasma considers this plan for 2 to 32 distinct integer keys when the page returns all columns, takes at most 16 rows and skips at most 64. Wide queries, complex filters and partial indexes use the general plan. Inspect the table again after adding or dropping an index.

A source page can contain up to 1,000 records. The [ordered list limits](FIND-MANY.md) apply to the page for each key. A result above 10,000 rows fails, counting repeated source keys each time. The returned column names, text and blobs must fit 16 MiB combined, including repeated groups.

Plasma checks each selected field against the remaining budget before copying it from the current SQLite row. It closes the statement on error and returns no partial groups. The limit covers output fields only. SQLite may still use additional memory for the current row, sorting and window functions. Bindings, keys and row containers also use memory. Use small source pages and narrow projections. Check query costs on representative data.

The target page accepts a [projection](PROJECTION.md). For example, `select: .Columns(["id"])` returns the identifier alone. The link column can be omitted from this projection. With `.All` the fields come from the inspected column list in catalogue order. Inspect the tables again after schema changes.

## Comparison scope

After [building the CLI and installing the locked development packages](CONTRIBUTING.md), run `python3 tests/relations.py`. The [reference driver](framework/parity/blood-relations.mjs) loads all fields with the Remix 3.5.0 table API and applies one explicit relation. The comparison checks the source rows and the complete related rows for each position. It converts Plasma’s single-row groups to an object or null for the comparison.

The 54 matching cases include ten refusals. The comparison sets page sizes explicitly. Seven differences are checked separately. Plasma validates the target fields and direction even for an empty source page. It refuses pages above 1,000 rows, requires an explicit target order and accepts exact column names without table qualifiers.

This comparison covers direct links with one explicit integer or text key, equality filters, ordered pages and reads after edits. It excludes inferred names and type conversions. Separate comparisons cover [composite keys](#composite-links), [projections](PROJECTION.md), [table hooks](RECORDS.md), [two levels of relations](NESTED.md) and [distinct matches across a join table](THROUGH.md).

## Composite links

Use `Relation.keys` when a link needs more than one field. For example, `plasma.sqlite.Relation.keys(.HasMany, ["owner", "shelf"], ["tenant", "id"], page)` returns a relation or a configuration error. A shelf in tenant A can then match only books whose owner is A and whose shelf identifier equals that shelf's ID. For the reverse link choose `.BelongsTo` with the same field order. Supply 1 to 16 matching pairs. Include every key in the input row and retain the next link's fields unchanged in an intermediate projection.

Pass the result to `db.related`, `db.related_nested` or `db.related_through`. Plasma binds complete tuples. Each result carries its source position so the reader can append directly to that group, even for repeated tuples. A composite equality can match two SQL null components. A one-column list skips nulls. Text components are case sensitive even if a database column uses `NOCASE`. A through query first pages links, then chooses the first row for each target primary key in the requested order, then pages those distinct targets. For one-column links to a target with a composite primary key, pass `.Remix35` as the last argument of `related_through`.

The [comparison](tests/composite.py) runs the same 110 requests before and after editing and reopening a disposable SQLite file. It includes repeated links, tenant isolation, nullable identities, reverse and nested loads, offsets and invalid declarations.
