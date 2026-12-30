---
name: plasma-data
description: Use the optional Plasma HTTP, SQLite and S3 packages in Blood apps, including deterministic tests, bound queries and transactional writes.
license: MIT
---

# Work with Plasma data packages

Check the entry package’s `package.blood`, `workspace.blood` and `package.lock`. New projects can combine `--client`, `--sqlite` and `--s3`. For an existing app missing a package, generate a disposable starter with the same CLI and compare its dependency, capability grants and lockfile. Preserve any existing Git pins and local changes.

## Pick the relevant boundary

- For HTTP, provide `plasma.client.Live` at the app boundary. Build a `plasma.client.Request`, set reasonable `timeout_ms` and `max_response_bytes`, then call `plasma.client.fetch`. Handle transport errors separately from unsuccessful HTTP responses. Check `reply.ok()` before decoding.
- For object storage, configure `plasma.s3.Store.open` with a fixed endpoint, signing region, bucket and development credentials. Allow plain HTTP only for an explicit loopback fixture. Pass a server-selected key, the `plasma.Upload` and the cancellation callback to `store.put`. Bound reads with `max_get_bytes` or `store.download`. Test a cancelled replacement and an empty object on a disposable bucket.
- For SQLite, open a private path outside public assets. Opening a database needs `std.sys.Fs` and `std.sys.Random`. Queries, wipes and resets also need `std.sys.Clock`. Use `std.sys.Host` at the app boundary. Reserve `std.sys.Random.Fixed` for isolated tests. Bind values with `?` placeholders and `plasma.sqlite.Value` variants. Use `execute`, `one` or `query`. Close the linear connection exactly once. A transaction callback commits on `.Ok` and rolls back on `.Err`. Check the affected row count when matching a version for an edit.

After migrating, inspect the table again with `db.inspect_table(name)`. For one row, use `db.create(table, values)`, `db.update_by_key(table, key, changes)` or `db.delete_by_key(table, key)`. Use the complete declared primary key. With a composite key, pass a `plasma.sqlite.Key.Named` containing each field once. Keep authorisation and version checks in the transaction. A key identifies a row and says nothing about the caller. Creation and update return the statement row before any `AFTER` triggers. A missing update is an error. A missing delete returns `.Ok(false)`.

Use `db.create_many(table, rows)` for an atomic import. Any field supplied in one row becomes a column in every row. Missing values in that column bind SQL null. Omit a field throughout the batch to use its SQLite default.

For lists, specify a stable order and end it with a unique column or key. Use `db.related` or `db.related_nested` to load one or two levels. Keep pages small. Each parent gets its own page and repeated parents count towards the result budget.

Use `db.update_many` or `db.delete_many` for a group. Include the ownership or version condition in `WriteScope`. Set `limit` and `order_by` together for a page. Set `max_rows` to roll back a wider change. The count excludes cascades and triggers.

For a join table, use `db.related_through` with two explicit `.HasMany` relations. Page the links first. Repeated links to the same target use one place on the target page. Keep the source and link keys available. Read the source rows and both relations inside the same transaction for a consistent snapshot.

For versioned documents, call `db.install_revisions()` during setup. Save with `db.save_document(collection, id, expected, body, metadata)` using JSON strings and zero for a new document. Keep the expected revision attached to the edit. Return the current snapshot with status 409 on a conflict. Restore a retained revision by copying it to a new one. A surrounding immediate transaction can combine a save with updates to application tables.

For browser editing, serve `req.drafts_script()` and accept `req.json_action<T>()` in a direct POST. Set both the router and the action limit if the document can exceed 8 KiB. A same-origin check alone does not establish identity. The optional local draft journal stores unencrypted copies on the current device. Exercise stale writes from two tabs and reopen the database in tests.

## Exercise HTTP and SQLite locally

In a starter created with `--client --sqlite`, save this as `app/import_tests.blood` and run `plasma test`. The tests use a fake service and in-memory databases.

```blood
namespace app

test "only save a successful reply" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed, plasma.client.Fake } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE tracks(name TEXT)", []).is_ok()
        for status in [200u16, 404u16] {
            let url = "https://catalogue.example.test/$status"
            let title = if status == 200 { "A & B" } else { "Unavailable" }
            plasma.client.Stub.on(.Get, url, status, title)
            let .Ok(reply) = plasma.client.fetch(plasma.client.Request.get(url)) else {
                assert false
                return
            }
            if reply.ok() {
                assert db.execute("INSERT INTO tracks VALUES (?)", [.Text(reply.text())]) is .Ok(1)
            }
        }
        let .Ok(rows) = db.query("SELECT name FROM tracks", []) else { assert false; return }
        assert rows.len() == 1 && rows[0].get("name").get()?.as_str() == .Some("A & B")
    }
}

test "create and edit one track" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE tracks(id INTEGER PRIMARY KEY, title TEXT UNIQUE)", []).is_ok()
        let .Ok(.Some(tracks)) = db.inspect_table("tracks") else { assert false; return }
        let .Ok(row) = db.create(tracks, [("title", .Text("First"))]) else { assert false; return }
        assert db.create(tracks, [("title", .Text("First"))]).is_err()
        let id = row.get("id").get()?.as_i64().get()?
        let key = plasma.sqlite.Key.Scalar(.Int(id))
        let .Ok(edited) = db.update_by_key(tracks, key, [("title", .Text("Second"))]) else { assert false; return }
        assert edited.get("title").get()?.as_str() == .Some("Second")
        assert db.delete_by_key(tracks, key) is .Ok(true)
        assert db.delete_by_key(tracks, key) is .Ok(false)
        assert db.update_by_key(tracks, key, [("title", .Text("Third"))]).is_err()
    }
}
```

For mixed sources, provide `plasma.Loader` and use `plasma.LoadCache` with server-defined keys. Test one slow or failing source alongside a working one. Bound HTTP waits and check cancellation. Keep authenticated results out of a shared cache unless access is isolated. In Airspace use `AIRSPACE_OFFLINE=1`, `AIRSPACE_DB` and `AIRSPACE_FEED_DB` with fresh files outside the public directories.

Use isolated fixtures for write tests. For a real app, also test the error branch and read the saved value back after reopening. The [package guide](https://github.com/plasmaframework/plasma/blob/main/PACKAGES.md) covers concurrent requests and rollback.
