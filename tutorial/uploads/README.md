# Parcel

Before the first build, run `blood pkg fetch` in this directory to verify the locked packages.

Run `plasma dev` and open the printed address. Select one to three small sample files, add an optional batch name and submit the native form. Try an empty file, repeated names and a file just over 128 KiB. Turn off scripting to exercise the same workflow.

This example inspects file metadata and byte counts in memory. It does not save files or display their contents. Use disposable data only. Plasma is a developer alpha and Blood is pre-alpha. Do not use in production.

## Adapt the handler

In `app/main.blood`, the `inspect` action opts into `.Multipart` with a limit of three files, four parts, 128 KiB per part and 256 KiB of combined part content. The router accepts up to 272 KiB of encoded body including boundaries and headers. Requests over that outer cap can receive a 413 before the application runs.

Check `req.form.files` for every upload and `req.form.file("files")` for the first. Text fields stay in `req.form.entries`. The submitted filename, field name and media type are untrusted. Escape all three for HTML and validate the bytes before interpreting them.

For a private application that needs persistence, choose a server-owned path outside the public directory. After validating the whole form and authorising the update, call `file.save(path, cancelled)`. This replaces that one destination atomically. The directory must already exist. Use an application-level quota and separate destinations for different owners. Never construct a path from a submitted filename.

Run `plasma test` to check validation and escaping. Run `plasma build` and then `./bin/app` from this directory to serve the standalone build. Keep `public/parcel.css` alongside the executable.
