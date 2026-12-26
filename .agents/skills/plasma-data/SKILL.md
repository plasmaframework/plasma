---
name: plasma-data
description: Use the optional Plasma HTTP client and SQLite packages in Blood apps, including deterministic tests, bound queries and transactional writes.
license: MIT
---

# Work with Plasma data packages

Check the entry package’s `package.blood`, `workspace.blood` and `package.lock`. New projects can request `--client` and `--sqlite` separately. For an existing app missing a package, generate a disposable starter with the same CLI and compare its dependency, capability grants and lockfile. Preserve any existing Git pins and local changes.

## Pick the relevant boundary

- For HTTP, provide `plasma.client.Live` at the app boundary. Build a `plasma.client.Request`, set reasonable `timeout_ms` and `max_response_bytes`, then call `plasma.client.fetch`. Handle transport errors separately from unsuccessful HTTP responses. Check `reply.ok()` before decoding.
- For SQLite, open a private path outside public assets. Bind values with `?` placeholders and `plasma.sqlite.Value` variants. Use `execute`, `one` or `query`. Close the linear connection exactly once. A transaction callback commits on `.Ok` and rolls back on `.Err`. Check the affected row count when matching a version for an edit.

For versioned documents, call `db.install_revisions()` during setup. Save with `db.save_document(collection, id, expected, body, metadata)` using JSON strings and zero for a new document. Keep the expected revision attached to the edit. Return the current snapshot with status 409 on a conflict. Restore a retained revision by copying it to a new one. A surrounding immediate transaction can combine a save with updates to application tables.

For browser editing, serve `req.drafts_script()` and accept `req.json_action<T>()` in a direct POST. Set both the router and the action limit if the document can exceed 8 KiB. A same-origin check alone does not establish identity. The optional local draft journal stores unencrypted copies on the current device. Exercise stale writes from two tabs and reopen the database in tests.

## Exercise both packages locally

In a starter with both flags, save this as `app/import_tests.blood` and run `plasma test`. The test uses a fake service and an in-memory database.

```blood
namespace app

test "only save a successful reply" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, plasma.client.Fake } {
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
```

For mixed sources, provide `plasma.Loader` and use `plasma.LoadCache` with server-defined keys. Test one slow or failing source alongside a working one. Bound HTTP waits and check cancellation. Keep authenticated results out of a shared cache unless access is isolated. In Airspace use `AIRSPACE_OFFLINE=1`, `AIRSPACE_DB` and `AIRSPACE_FEED_DB` with fresh files outside the public directories.

Use isolated fixtures for write tests. For a real app, also test the error branch and read the saved value back after reopening. The [package guide](https://github.com/plasmaframework/plasma/blob/main/PACKAGES.md) covers concurrent requests and rollback.
