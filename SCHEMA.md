# Inspect a SQLite schema

Use `plasma new catalogue --sqlite`. Save the following test as `app/guide_tests.blood` and run `plasma test`. This example uses a private in-memory fixture. The inspection methods only read the catalogue.

```blood
namespace app

test "inspect the catalogue before reading a column" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let sql = "CREATE TABLE Pages(id INTEGER PRIMARY KEY, title TEXT NOT NULL DEFAULT 'Draft')"
        assert db.execute(sql, []).is_ok()
        assert db.has_table("Pages") is .Ok(true)
        assert db.has_column("Pages", "title") is .Ok(true)
        assert db.has_column("Pages", "archived") is .Ok(false)
        let .Ok(.Some(info)) = db.inspect_table("Pages") else { assert false; return }
        assert info.columns[0].primary_key == 1
        assert info.columns[1].not_null && info.columns[1].default_sql == .Some("'Draft'")
    }
}
```

## Check for a table or column

These two predicates follow the Remix 3.5.0 SQLite driver. Both return `Result<bool, str>`. A missing object gives `.Ok(false)`. Handle a storage error separately.

* `db.has_table("Pages")` checks the exact table name in the catalogue. A view returns false.
* `db.has_column("pages", "title")` follows SQLite’s table lookup, which ignores ASCII case. The column name must match exactly. A view can have visible columns. Generated and hidden columns are omitted, as in `PRAGMA table_info`.

An optional final schema argument accepts `"main"` or the empty string. Keep the table name separate. `"main.Pages"` is one literal name containing a dot. Names may contain quotes and spaces. Plasma rejects embedded NULs, temporary schemas and attached databases.

## Read more detail

The following methods are Plasma extensions. `db.table_names()?` lists tables in binary name order, excluding views and reserved `sqlite_` names. `db.inspect_table(name)?` uses the exact spelling from that list. It returns `.None` for an absent table or view. Each inspection takes a consistent snapshot or uses the caller’s active transaction, including uncommitted schema changes.

| Field | Meaning |
| --- | --- |
| `columns` | Visible columns in declaration order. `declared_type` is the declared SQL type. `not_null` is SQLite’s flag. An integer primary key can report false. `primary_key` is the one-based position in the key, or zero outside it. |
| `columns[i].default_sql` | The SQL expression as reported by SQLite. A missing default gives `.None`. An explicit `DEFAULT NULL` gives `.Some("NULL")`. |
| `indexes` | Named and automatic indexes sorted by name. `is_unique` and `partial` report their flags. `origin` is `c` for an explicit index, `u` for a unique constraint or `pk` for a primary key. `terms` holds column IDs and names in index order. |
| `foreign_keys` | One entry per column. Entries with the same `id` form a key. `position` starts at zero. A missing `parent_column` means that the reference uses the parent key implicitly. Update, delete and match fields follow `PRAGMA foreign_key_list`. |

The reader does not infer index expressions, sort directions, collations, partial predicates or deferred constraints. For an index on an expression such as `lower(Title)`, `Database.open_read_only` reports `cid: -2` and `name: .None` for that term. The pinned Blood driver can refuse to prepare the foreign-key report for a file with such an index. On that specific read-only failure Plasma uses the single stored `CREATE TABLE` declaration in an isolated in-memory database to recover the reference metadata. No rows, index definitions or triggers are replayed. The declaration limit is 1 MiB. Writable opens of these files are still unsupported by the native driver.

## Reproduce the checks

After [building the CLI and installing the locked development packages](CONTRIBUTING.md), run `python3 tests/schema.py`. It compares the two predicates against [the pinned SQLite driver](framework/parity/blood-schema.mjs) across an empty database, a populated schema, an alteration and a removal. It verifies the extension fields separately with SQL through `db.exec` and Python’s SQLite library, and checks that the database bytes stay unchanged. Two further read-only snapshots include expression indexes and composite references. The writable refusal is checked separately.
