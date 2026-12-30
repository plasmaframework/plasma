# Your first Plasma app

Plasma is a developer alpha and Blood is pre-alpha. Blood’s ownership checker has known gaps. Its cryptography and TLS are unaudited. Do not use in production.

Run `blood pkg fetch` first. Run `plasma dev` and visit the address it prints. Change the greeting in `app/main.blood`. A successful rebuild reloads the page. A failed one leaves the last working server running. The named routes share a handler between HTTP requests and the in-memory test. Keep untrusted data escaped with `plasma.escape_html`.

Run `plasma routes --table` to see the routes defined by `build()` in `app/route_map.blood`. This executes project code. Use it only in a trusted checkout. `plasma doctor --strict` inspects the project files without executing them. `plasma doctor --fix` can restore a missing route entry from the starter, so recover any custom routes from version control first.

Run `plasma test`, then `plasma build` and `./bin/app`. Alternatively, use Blood 0.0.26 directly with `blood test` and `blood run app.main`. The first build needs access to the pinned Blood packages or a warm Blood package cache.

Working with a coding agent? Start with [AGENTS.md](AGENTS.md). The bundled skills cover project setup, routes, forms, HTTP and SQLite. Run `plasma skills list` to see them.

The default address is `127.0.0.1:8055`. The port spells `BOSS` in a sufficiently generous typeface. Set `HOST` or `PORT` to change the address. For one development session, try `plasma dev --port 8056`.

For an app that fetches data, use `plasma new example --client` and look at `client/client_tests.blood`. For local persistence, use `plasma new example --sqlite` and look at `sqlite/database_tests.blood`. Combine both flags to include both packages. Each project has its own sources and lockfile.

Plasma’s MIT licence is in `licenses/Plasma.txt`. Keep the notices in `licenses/` when redistributing the framework. Choose your own licence for code you write.
