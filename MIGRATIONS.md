# Upgrade SQLite schemas

Generate a project with `plasma new journal --sqlite`. Put this test in `app/guide_tests.blood` and run `plasma test`. The migration creates a table and records its ID. A second run has no SQL to execute. The final call undoes that migration.

```blood
namespace app

test "upgrade a notebook and inspect its journal" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let steps = [plasma.sqlite.Migration {
            id: "0001", name: "notes",
            up: "CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL)",
            down: .Some("DROP TABLE notes"),
        }]
        let .Ok(plan) = db.migrate(steps, plasma.sqlite.MigrationOptions { dry_run: true })
            else { assert false; return }
        assert plan.applied.len() == 1 && plan.sql[0] == steps[0].up
        assert db.migrate(steps).is_ok()
        let .Ok(status) = db.migration_status(steps) else { assert false; return }
        assert status[0].state == .Applied && status[0].batch == .Some(1)
        let .Ok(again) = db.migrate(steps) else { assert false; return }
        assert again.sql.is_empty()
        let undo = plasma.sqlite.MigrationOptions { direction: .Down, step: .Some(1) }
        let .Ok(result) = db.migrate(steps, undo) else { assert false; return }
        assert result.reverted[0].id == "0001"
    }
}
```

Use trusted SQL kept alongside the source. Never pass request data into migration definitions. Run one migrator at a time during setup, outside application transactions. Use a disposable copy first. Blood is pre-alpha and Plasma remains a developer alpha.

## Select a range

List every migration, including earlier releases. Use a non-empty name and an ID of one to 64 digits. Use a consistent width because text order places `10` before `2`. Duplicate IDs fail before journal creation.

- The default `.Up` runs pending entries in ascending order. `.Down` reverts applied entries in reverse order. A missing down script blocks the entire selected rollback. An empty script still changes its journal entry.
- Choose `step: .Some(2)` for at most two entries, or `to: .Some("0001_notes")` for an inclusive boundary. A bare ID is also valid. Zero steps, an unknown target or both options together fail.
- A dry run returns the selected SQL and projected `applied` or `reverted` entries. It creates no journal and executes no SQL. It cannot diagnose every SQL error.
- Each migration has its own immediate transaction. A failed script rolls back its schema changes, data and journal entry. Earlier completed migrations remain committed. Check `migration_status` before retrying.

## Inspect the journal

The default `data_table_migrations` table records `id`, `name`, `checksum`, `batch` and the SQLite UTC timestamp `applied_at`. To use a different table set `journal_table` in the options and pass that name as the second argument to `migration_status`. Choose a simple ASCII identifier in the main database. The optional `main.` prefix selects the same table. Reserve this table for the runner.

Status is read-only. `.Pending` entries have no journal row. `.Applied` entries have the recorded SHA-256 digest of the exact UTF-8 up script, including whitespace. All newly applied entries in one call share a batch, one greater than the largest remaining batch. `.Drifted` means the recorded up script has changed. Restore the original and add a new migration. Drift blocks both directions. `.Missing` means a journal row lacks a definition. It blocks forward migration. A rollback may still undo known entries, leaving unknown ones in place.

## Comparison scope

[The generated application check](tests/migrations.py) uses Remix 3.5.0 with the pinned SQLite adapter as a development reference. It compares ordered results, SQL, table definitions, records, journal metadata and failure categories. Two files stay with their respective drivers. A third file changes drivers after each operation. These 50 calls run in UTC and check reported timestamps against the journal. Run `python3 tests/migrations.py` after rebuilding the CLI and installing the pinned development packages.

SQLite stores `applied_at` as UTC text without a time zone. Plasma returns that text unchanged. The pinned Remix runner parses it as local time when creating a JavaScript `Date`. In a separate check both drivers read the same January and July entries in UTC and `Australia/Sydney`. In Sydney, Remix reports an instant 11 hours earlier in January and 10 hours earlier in July. Use the stored UTC value when comparing migration times across hosts.

Use `entry.applied_time()` for the stored UTC instant. Use `entry.applied_time(.Local)` to reproduce JavaScript's interpretation of a zone-free journal timestamp on the same machine. For ambiguous civil times it selects the first occurrence. A skipped civil time moves forwards by the gap. The [comparison](tests/migrations.py) covers UTC, Sydney, Lord Howe, New York and Kathmandu. Changing the interpretation never rewrites the journal.

## Register scripts

`Migration.from_directory(folder, up, down)` parses a decimal prefix of 1 to 64 digits and a non-empty label separated by an underscore. `down` is optional. Build a `MigrationRegistry` with `MigrationRegistry.new(entries)` or start empty. `registry.register(item)` refuses a duplicate identifier. Pass `registry.list()` to the native runner for an independent snapshot. Decimal IDs sort by their spelling, including leading zeroes. The [installed package](MODULES.md) supports locale sorting of general JavaScript descriptor IDs and Node directory discovery.

Use plain DDL and DML and keep connection settings outside migrations. The guarded runner accepts `auto` and `required` directives in the up script and refuses `none`. Only a complete comment such as `-- data-table/transaction: required` counts. An explanatory suffix makes it an ordinary comment. Two directives fail. `Migration.transaction` overrides comments in both directions. To honour an explicit `none` choice, set `MigrationOptions.allow_unwrapped` to true. Earlier statements can then commit without a journal entry if a later statement fails. Inspect both schema and journal before retrying. The driver checks journal writes and rejects transaction control inside scripts.

## Rebuild a disposable database

**These calls destroy existing data.** Use only a disposable database with one owner. Close all other connections and reserve its private directory and SQLite companion paths. Never use a shared or live database. Both memory and file handles support these operations.

- `db.wipe()` closes the current database, removes its file and any `-wal`, `-shm` and `-journal` companions and opens a fresh database with the original connection options. A memory handle gets a new in-memory database.
- `db.reset(entries)` wipes and migrates. An optional second argument names the journal. `db.reset_with(entries, journal, seed)` then runs the supplied callback on the replacement. Earlier migrations and successful seed statements can remain after an error. Use a transaction around the seed when it must succeed as a unit.
- A read-only connection, active transaction, changed file identity or linked file prevents a wipe. Keep the path exclusively controlled throughout. The operation spans several filesystem calls. If a failure occurs after closing the old file, close the failed handle and inspect all paths before reopening.
