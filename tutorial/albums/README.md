# Album library

Before the first build, run `blood pkg fetch` in this directory to verify the locked packages.

Edit three records with native HTML forms, typed middleware and SQLite. No browser scripting is needed.

Run `plasma dev` with Blood 0.0.23 and open the printed address. Choose a record, change its title and save. Reload the page or restart the app to see the saved entry. The private file `albums.sqlite` lives in the working directory. Use one server per file.

## Follow a submission

1. In `app/main.blood`, `routes` pairs the GET editor with a PATCH action. The form sends a normal POST with a hidden `_method` field.
2. `Forms.middleware` registers response headers and checks the submitted origin and media type. It parses up to four fields before applying the method override. The router keeps the original method available through `req.original_method()`.
3. The named `save` middleware checks single-value fields and puts an `Edit` under a `ContextKey<Edit>`. The handler reads that value from this request. The form keeps submitted text when validation fails. Try entering only spaces to see HTTP 422.
4. SQLite updates the selected record only if the submitted revision still matches. Open the same record in two tabs and save both. The second tab returns HTTP 409 and offers **Reload album**.
5. A successful edit sends HTTP 303 to the named GET route. Refreshing follows the saved record without repeating the write.

Run `plasma test` for the in-memory comparison. Run `plasma build` and then `./bin/app` from the project directory for the standalone build. Keep `public/albums.css` alongside the app.

Plasma is a developer alpha and Blood is pre-alpha. Blood’s ownership checker has known gaps. Its cryptography and TLS are unaudited. Do not use in production. The editor is a local HTTP example with no accounts. Anyone who can reach the server can change the records.
