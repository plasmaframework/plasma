# Parcel

Run `blood pkg fetch` once to verify the locked packages. Run `plasma dev` and open the printed address. Use disposable files with this demo. Anyone who can reach the server can replace or remove the saved file and see its metadata.

To change the inspection page, open `app/main.blood` and edit `parcel`. The `Parcel` layer passes the request and cancellation check into this function. Keep the cancellation checks around file operations and when processing a batch.

## Inspect a small batch

The home page accepts up to three files, 128 KiB each and 256 KiB of combined content including the optional batch name. Try an empty file, repeated names and a file just over the limit. The inspector discards each batch after the request. It never displays the file contents.

`inspect` uses the buffered `.Multipart` middleware. The router accepts 272 KiB including part headers and boundaries. The transport can refuse a larger request before entering the app.

## Save a larger file

Follow **Save a larger file on this server** to `/store`. Choose one file up to 8 MiB. The browser follows a 303 redirect after saving. Reload to see the saved name, type and exact size without resubmitting the file. Try replacing it with an oversized file, follow **Try another file** and check the earlier file is still there. Use **Remove file** to clear the store. Both workflows work with scripting disabled.

In `app/main.blood`, `serve_uploads_on` gives just the `publish` action a 9 MiB encoded multipart allowance. The server writes incoming file data into `out/parcel/staging`. It calls the handler only after validating the entire submission. The handler selects the fixed key `latest` in a private `FileStore` at `out/parcel/files`. Each replacement publishes metadata and file bytes together. The example stores one object across restarts. Keep this directory private and outside any static file root.

The four workers share a 16 MiB limit on temporary file content. A 503 means other uploads may have taken the remaining space. Try again after they finish. The previous file stays available. Keep extra space for the saved object and its replacement.

For two ports in one process, run `PORT=8055 PARCEL_SECOND_PORT=8056 ./bin/app` after building Parcel. Both listeners use the same host, four workers, queue, staging limit and saved file. Either port can replace that file. If either bind fails the server exits without announcing a partial start. Separate processes have independent allowances.

`req.form.file("doc")` returns the first matching file. `req.form.files` holds all files and `req.form.entries` holds text. Use `file.size()`, `file.read_chunk(0)` or `file.open_reader()` for a staged upload. Its `bytes` vector is empty. Names, types and field names come from the sender. Escape them for HTML and never turn a submitted name into a filesystem path.

## Adapt the example

Authorise each write, check the content and set per-owner quotas before storing real data. Use a private directory and keys chosen by your app. If all you need is one file without metadata, `file.save(path, cancelled)` atomically replaces a server-chosen path whose parent exists.

Run `plasma test` for the small in-memory actions and `plasma build` to create `./bin/app`. Start the binary in this directory with `public/parcel.css` alongside it. Plasma is a developer alpha and Blood is pre-alpha. Keep this demo out of production.
