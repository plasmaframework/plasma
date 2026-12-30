# Keep JSON document history in SQLite

Use [Plasma’s SQLite package](PACKAGES.md#work-with-sqlite) when an editor needs to save a document, detect a stale edit or recover an earlier version. A document has one current revision and a bounded history. Collections keep keys separate. An application can use the same id in `pages` and `settings`.

## Try two edits

Run `plasma new notebook --sqlite`, change into `notebook` and run `blood pkg fetch`. Add the following file as `app/notes_tests.blood` and run `plasma test`. This example uses an in-memory database and a fixed clock.

```blood
namespace app

test "an old edit cannot replace a newer note" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.install_revisions().is_ok()

        let first = db.save_document("notes", "trip", 0, "{\"text\":\"Meet at ten\"}", "{\"title\":\"Trip\"}")
        let .Ok(.Saved(note)) = first else { assert false; return }
        let edit = db.save_document("notes", "trip", note.revision, "{\"text\":\"Meet at nine\"}", note.metadata)
        let .Ok(.Saved(next)) = edit else { assert false; return }

        let stale = db.save_document("notes", "trip", note.revision, "{\"text\":\"Meet at noon\"}")
        let .Ok(.Conflict(current)) = stale else { assert false; return }
        assert current == next
        let undo = db.restore_document("notes", "trip", current.revision, note.revision)
        let .Ok(.Saved(copy)) = undo else { assert false; return }
        assert copy.revision == 3 && copy.body == note.body
    }
}
```

For a file-backed application, open a private database outside the asset directories and call `db.install_revisions()` during startup. It creates the tables `plasma_documents` and `plasma_revisions` together, or verifies the existing pair. These names and schemas belong to the package. It leaves other tables, journal mode and `user_version` alone. Keep the connection open while serving requests and serialise access to it. Two processes opening the same file can encounter a temporary SQLite lock before either starts a write.

## Read and write

The methods below return `Result<T, str>` and require `std.sys.Fs` and `std.sys.Clock`. The table shows the value inside `.Ok`. The collection is the first argument to each method.

| Method | Success value |
| --- | --- |
| `document(collection, id)` | `Option<Revision>` for the latest saved value |
| `document_info(collection, id)` | `Option<RevisionInfo>` for the latest revision, timestamp and metadata without reading the body |
| `document_at(collection, id, revision)` | `Option<Revision>` for one retained revision |
| `documents(collection, after, limit)` | `Vec<RevisionInfo>` ordered by id. Start with `after = ""` and pass the final id as the next exclusive cursor. The default limit is 200, with a range of 1 to 1,000. |
| `history(collection, id)` | `Vec<RevisionInfo>` ordered by descending revision, including the current value |
| `save_document(collection, id, expected, body, metadata, keep)` | `RevisionWrite` for a conditional save. The default metadata is `"{}"`. |
| `restore_document(collection, id, expected, source, keep)` | `RevisionWrite` for a new copy of a retained body and its metadata |

`RevisionInfo` exposes `id: str`, `revision: u64`, `updated_ms: i64` and `metadata: str`. A `Revision` adds `body: str`. Both types support `std.Json`. The two JSON fields are strings, preserving whitespace, number spelling and escapes. Use `std.json.encode` to save a model and `std.json.decode<T>` to read one. The metadata can carry a title or other projection for collection listings. The listing and history omit document bodies. A missing document returns `.None`, even though an existing document may store the JSON value `null`.

## Handle concurrent changes

Pass `expected = 0` to create a document. For a subsequent save or restore, send the revision you actually edited.

- `.Saved(row)` gives the new revision. The counter begins at 1. A byte-identical write still advances it.
- `.Conflict(current)` gives the winning revision without modifying it. Keep the local changes and let the editor compare or merge them. A stale expected revision takes precedence over a missing restore source.
- `.Missing` means there is no current document for a non-zero expectation, or the requested restore source is absent.

A write uses an immediate transaction to check the current revision, append the snapshot, update the listing and prune old snapshots. Within another transaction the write uses a savepoint. For a group of dependent changes start with `db.transaction_immediate()`. Propagate `.Err` from the outer callback if a conflict or missing value should undo earlier changes too. A successful inner result stays provisional until the outer transaction commits.

## Limits

- Collection names and ids are case sensitive, 1 to 128 UTF-8 bytes, without NUL. Collection scoping provides no access control. Authorise every read and write before passing keys to the store.
- The body is at most 1 MiB. Metadata is at most 4 KiB. Each must contain one complete JSON value, respecting Blood’s nesting limit. Unpaired surrogate escapes are refused. The application validates its own fields and decides which metadata to expose. The server’s independent request body limit also applies.
- `keep` defaults to 30 revisions including the current one and accepts 1 to 100. The value applies to that write. Increasing it later cannot recover pruned revisions. To support a bin, store a deletion flag in your model. Restoring content also copies its old metadata, so validate current application rules before restoring.
- `updated_ms` records server wall time in milliseconds since the Unix epoch. Clocks may repeat or move backwards. Use the revision for ordering within one document. It cannot exceed 9,007,199,254,740,991.
- Input validation, schema mismatches and storage failures return `.Err`. Handle them separately from an application conflict. See the [revision tests](sqlite/revisions_tests.blood) for rollback, retention, invalid input and reopen cases.
