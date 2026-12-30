# Change a group of rows

Use `Database.update_many` and `Database.delete_many` when a single condition describes the group you want to change. Both return the number of rows changed directly. A valid request with no matches returns zero.

## Close the two oldest tasks

An editor closes the first two open tasks for one team. Two tasks arrived on the same day, so the query sorts by ID as well as opening date. The third task stays open. Another team’s tasks stay untouched.

```blood
namespace app

test "close one ordered page and refuse a wider deletion" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let create = "CREATE TABLE tasks(id INTEGER PRIMARY KEY, team TEXT, opened TEXT, closed INTEGER)"
        assert db.execute(create, []).is_ok()
        let seed = "INSERT INTO tasks VALUES(1,'A','2026-12-21',0),(2,'A','2026-12-21',0),(3,'A','2026-12-22',0),(4,'B','2026-12-21',0)"
        assert db.execute(seed, []).is_ok()
        let .Ok(.Some(tasks)) = db.inspect_table("tasks") else { assert false; return }

        let page = plasma.sqlite.WriteScope {
            filter: [("team", .Text("A")), ("closed", .Int(0))],
            order_by: [("opened", .Asc), ("id", .Asc)],
            limit: .Some(2),
        }
        assert db.update_many(tasks, [("closed", .Int(1))], page) is .Ok(2)
        assert db.count(tasks, [("closed", .Int(0))]) is .Ok(2)
        assert db.count(tasks, [("id", .Int(3)), ("closed", .Int(0))]) is .Ok(1)

        let done = plasma.sqlite.WriteScope {
            filter: [("team", .Text("A"))],
            predicates: [("closed", .Eq(.Int(1)))],
            max_rows: 1,
        }
        assert db.delete_many(tasks, done).is_err()
        assert db.count(tasks) is .Ok(4)
        done.max_rows = 2
        assert db.delete_many(tasks, done) is .Ok(2)
        assert db.delete_many(tasks, done) is .Ok(0)
    }
}
```

## Choose the scope

- The [filters and predicates](PREDICATES.md) must all match. Use an explicit team or workspace condition when the change belongs to one owner. Empty conditions and a list containing only `.NotInList([])` fail. Other conditions can still match every row.
- For all matches, leave `limit`, `order_by` and `offset` at their defaults. For a page, set both `limit` and `order_by`. Include a unique final sort field when the order matters. A zero limit still validates the query. The offset skips matching rows. Skip the offset when repeatedly taking the first page of a shrinking set.
- `max_rows` defaults to 1,000 and accepts 1 to 10,000. It rejects a larger selected page or rolls back a wider change. It does not truncate the change or cap the work done by SQLite. Cascades and trigger writes participate in the transaction and are excluded from the direct row count.
- Each change accepts 1 to 128 fields. A scope accepts up to 128 filter fields, 128 predicates with a total of 1,000 operands, and 128 order columns. A selected page can contain at most 1,000 rows and 1,000 primary-key values. For a two-column key that allows up to 500 matching rows on one page.

## What happens inside the transaction?

Plasma rechecks the inspected main table inside an immediate transaction, or a savepoint in a surrounding transaction. It uses the same declared key and column checks as [single-row changes](KEY-WRITES.md). Primary-key changes and duplicate filter or update fields fail. Updates use `OR ABORT` to avoid replacing a neighbour on a uniqueness conflict.

A paged change reads only the primary-key columns in the requested order. It moves the selected values into the parameters of one write, including any text and binary fields. You can reuse the same scope on another call. That call reads a fresh page. A selected null key fails the whole call. For text keys, the second step compares the original spelling byte for byte. This matters when the column’s collation treats two distinct keys as equal. Without a page the conditions go directly into the write. No per-row application callback runs.

## Compare with Remix

After [preparing the CLI](CONTRIBUTING.md), run `python3 -B tests/filtered_writes.py`. The [generated application](tests/filtered_writes.blood.in) and the [development fixture](framework/parity/blood-filtered-writes.mjs) run the same filters through Plasma and Remix 3.5.0’s `updateMany` and `deleteMany`. The comparison covers 70 shared cases, including 16 refusals. Each call uses a fresh file. An independent SQLite check applies the expected primary keys, reopens the file and verifies every table, integrity and foreign keys.

Eight differences are separate. Plasma checks the size of three changes, rejects a key change and a duplicate filter, requires a limit and an order together and rejects a selected null key. The comparison covers direct row counts. It leaves hooks, timestamps, joined changes and arbitrary Boolean expressions open.
