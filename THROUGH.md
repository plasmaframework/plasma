# Read songs through a playlist

A listener can save the same song twice. Show the two highest-rated songs among each playlist’s three latest picks. A repeat uses one of the three picks, but the song appears only once in the result.

Create a project with `plasma new playlists --sqlite`. Save this example as `app/guide_tests.blood` and run `plasma test` in the project directory.

```blood
namespace app

test "the latest three picks yield two distinct songs in score order" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE playlists(id INTEGER PRIMARY KEY)", []).is_ok()
        assert db.execute("CREATE TABLE picks(id INTEGER PRIMARY KEY, playlist INTEGER, song INTEGER)", []).is_ok()
        assert db.execute("CREATE TABLE songs(id INTEGER PRIMARY KEY, title TEXT, score INTEGER)", []).is_ok()
        assert db.execute("INSERT INTO playlists VALUES(1),(2)", []).is_ok()
        assert db.execute("INSERT INTO picks VALUES(1,1,10),(2,1,11),(3,1,12),(4,1,12)", []).is_ok()
        assert db.execute("INSERT INTO songs VALUES(10,'Gold',10),(11,'Indigo',9),(12,'Blue',6)", []).is_ok()

        let .Ok(.Some(playlists)) = db.inspect_table("playlists") else { assert false; return }
        let .Ok(.Some(picks)) = db.inspect_table("picks") else { assert false; return }
        let .Ok(.Some(songs)) = db.inspect_table("songs") else { assert false; return }
        let latest = plasma.sqlite.Relation {
            kind: .HasMany, target_key: "id", foreign_key: "playlist",
            page: plasma.sqlite.FindMany {
                order_by: [("id", .Desc)], limit: 3, select: .Columns(["song"]),
            },
        }
        let best = plasma.sqlite.Relation {
            kind: .HasMany, target_key: "song", foreign_key: "id",
            page: plasma.sqlite.FindMany {
                order_by: [("score", .Desc), ("id", .Asc)], limit: 2, select: .Columns(["title"]),
            },
        }
        let result = db.transaction() { mut tx =>
            let rows = tx.find_many(playlists, plasma.sqlite.FindMany { order_by: [("id", .Asc)] })?
            tx.related_through(playlists, rows, picks, latest, songs, best)
        }
        let .Ok(groups) = result else { assert false; return }
        assert groups.len() == 2 && groups[1].is_empty()
        assert groups[0].len() == 2
        assert groups[0][0].values[0].as_str() == .Some("Indigo")
        assert groups[0][1].values[0].as_str() == .Some("Blue")
    }
}
```

## Follow the two links

Call `db.related_through(source, rows, middle, outer, target, inner)`. The result has one group per input row, in the original order. Repeated input keys keep their own groups. No matches means an empty group. Use [nested relations](NESTED.md) if you need the picks themselves alongside their songs.

Supply two [.HasMany relations](RELATIONS.md). On each link `target_key` names the column in the table you start from and `foreign_key` names the column you reach. In the example the first link follows `playlists.id` to `picks.playlist`. The second follows `picks.song` to `songs.id`.

1. [Filter, order and page](FIND-MANY.md) the picks for each playlist. Repeated picks count towards this page. Gold drops out here because three picks are more recent.
2. Collect the songs reachable through those picks. Apply the song filters and sort all matching songs together for each playlist. Use a unique final sort column to break ties.
3. Keep the first occurrence of each song’s primary key, then apply the song offset and limit. In this example Indigo ranks above Blue despite Blue having the latest pick.

Keep the source key unchanged in the supplied rows. A [projection](PROJECTION.md) on the middle table must retain the second link’s starting key under its original name. Selecting only that column saves space. The target projection can omit both its primary key and its link column.

## Size the read

- Each link accepts a single integer or text key. Matching uses the exact type and text bytes, including on `NOCASE` columns. An empty string is a key. A null link produces no match.
- For this single-column implementation the target must have one declared primary key column. If SQLite permits several null primary keys, only the first matching null identity counts per source.
- Order each page explicitly. The default limit is 200 and the maximum is 1,000. Use at most 1,000 source rows and at most 1,000 middle rows across all groups.
- The middle rows and target groups share 10,000 rows and 16 MiB of projected field names, text and blobs. Repeated positions count each time. An error discards the whole read. Narrow the projection or page to stay within the limits.

Plasma uses at most two additional SELECTs. Use a [transaction](PACKAGES.md#statement-results) around all three reads for one snapshot. A small target page still allows SQLite to scan and sort all matching targets. Index the link columns, narrow the filters and keep the first page small. These budgets bound the returned data and middle page. They do not cap SQLite’s work or temporary storage.

After removing duplicate links on the middle page, Plasma can bind just the endpoints of a complete interval of two or more integers. A gap keeps the exact keys. For two to 64 sparse integer keys, Plasma supplies a table of bound values. Other sets use an ordinary parameter list. Every form checks the stored type, orders the combined matches and reads the statement to completion. An error on a later row can still fail the read after a page fills.

## Compare with Remix

After [preparing the CLI and comparison packages](CONTRIBUTING.md), run `python3 -B tests/through.py`. The [development driver](framework/parity/blood-through.mjs) calls Remix 3.5.0’s `hasManyThrough`. The [generated consumer](tests/through.blood.in) uses Plasma’s public SQLite API. A third implementation computes the expected groups one source at a time. The [native checks](sqlite/through_tests.blood) exercise omitted columns, field and row limits, invalid text and transaction rollback.

The 68 matching cases include 11 refusals and five reads after edits and reopening. One of these filters both picks and songs after a link moves and a higher-scoring song appears. The comparison records nine differences separately when Remix skips target validation on an empty page, accepts an omitted source key or permits a larger page. Plasma validates both link descriptions even with no matches and may skip decoding discarded rows.

This comparison covers two explicit single-column links. See [composite links](RELATIONS.md#composite-links) for ordered tuples and composite target identities.
