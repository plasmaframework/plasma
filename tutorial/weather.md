# Build Cirrus in Blood

Turn a single Sydney page into a weather app for 20 cities. Explore two decades of observations and build a journal that catches conflicting edits.

> **Developer alpha.** Blood is pre-alpha. Blood’s ownership checker has known gaps. Its cryptography and TLS are unaudited. Do not use in production. Use a private test database and keep personal information out of shared notes.

<!-- screenshot sydney -->

## Getting started

Use [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), a supported compiler and linker, and the Blood edition of `plasma`. The app runs from its project directory. With a clean package cache the first compilation needs Git and access to Blood’s pinned packages. All the forecasts, observations and artwork for the lessons are included.

Starting from the [Plasma source](https://github.com/plasmaframework/plasma), build the CLI and put `bin/` first on your path for this terminal.

```sh
blood --version
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
plasma --help
```

If you already have the compiled CLI on your path, skip that build. The help text should say **Blood 0.0.28**. Choose a working directory outside the checkout. To run the finished example straight away, use the following commands.

```sh
plasma new finished --weather
cd finished
blood pkg fetch
plasma dev
```

Each project includes this tutorial at `/tutorial` on its running server. You can also open `public/tutorial.html` offline. To follow the seven lessons, stop the finished example with Ctrl+C and start in a separate working directory.

Plasma listens on `127.0.0.1:8055` by default. That’s `BOSS` if you squint. If another app has already claimed the title, use `plasma dev --port 8056` for one session or `export PORT=8056` in this terminal for both the development server and the finished executable.

Open `plasma.json` to check your current lesson. To revisit an earlier one, pass its number to `--lesson` when creating a project in a fresh directory.

Each lesson is runnable. Stop the development server with Ctrl+C before moving on. Keep your changes in version control. The CLI checks the files it will replace and stops on a conflicting edit.

## Serve Sydney

```sh
plasma new cirrus --weather \
  --lesson 1
cd cirrus
blood pkg fetch
plasma dev
```

Open the address printed by Cirrus. You should see **Sydney**. Visit `/api/weather` and expect a 404. You have a working HTTP application with just one page.

Open `cirrus/main.blood`. Registration gives a route a method, a pattern and a name.

```blood
let router = plasma.Router.new()
router.add("GET", "/", "page")
```

The `FirstPage` layer supplies the handler. Change Sydney to your neighbourhood in the heading and save. The supervisor rebuilds the Blood source and replaces the server. The browser reloads when the new build is ready. With scripting disabled, refresh manually. Try a syntax error. The previous working build continues to serve requests. Restore the original line before continuing.

The `runtime` directory contains Plasma itself. `workspace.blood` joins the two packages. The same application handler also accepts an in-memory request through `router.fetch`. Try adding this test at the end of `cirrus/main.blood`. Run `plasma test` and restore the file before lesson two, which replaces the first page.

```blood
test "Sydney works without a listening socket" {
    provide { FirstPage, std.sys.Fs.Empty } {
        let router = plasma.Router.new()
        router.add("GET", "/", "page")
        let response = router.fetch(plasma.Request.new("GET", "/"))
        assert response.status == 200
        assert response.body_text().contains("<h1>Sydney</h1>")
        assert router.fetch(plasma.Request.new("POST", "/")).status == 405
    }
}
```

The `provide` block supplies the app handler and an empty filesystem. Try replacing the first `GET` with `POST` and watch the test fail. The HTTP server uses the same route selection as this test.

## Fetch forecasts

```sh
plasma lesson 2
plasma dev
```

Open `/api/weather?places=sydney,melbourne` and find `places`. The first current temperature is 22.5°C, the second is 23.5°C. The server reads an Open-Meteo snapshot from 20 December 2026. `source` tells you where each forecast came from.

Follow the request through `cirrus/state.blood` and `cirrus/forecast.blood`. Each city ID selects coordinates from `data/cities.json`. The application verifies that each hourly temperature has a matching timestamp, that enough hours follow the current reading and that all seven days are present.

Lesson two adds `plasma.client` to the workspace. Look for `needs { plasma.client.Client, std.sys.Clock }` on `Forecasts.places`. These are services the caller must supply. In `cirrus/main.blood` the app chooses `plasma.client.Live` for live forecasts or `plasma.client.Fake` for offline use.

From this lesson onwards, `plasma.serve_concurrent` runs the `Application` handler on a bounded pool of workers. A worker reserves the cities it needs, then releases the cache lock before contacting the provider. If another request asks for a city during that refresh, it can use the previous reading or the saved forecast immediately.

Cirrus builds a `plasma.client.Request` per missing forecast. It sets a four-second timeout and a 256 KiB response limit, then calls `plasma.client.fetch_all(requests, 4)`. The results stay in city order even when requests finish out of order. In `cirrus/forecast_tests.blood` a test advances the clock by 59 seconds and then one more second to check exactly when a retry is allowed.

To see the difference between a server error and a failed connection, add this test to `cirrus/forecast_tests.blood` and run `plasma test`. Both requests stay in memory. Remove the test when you finish experimenting.

```blood
test "a forecast service can reply or time out" {
    provide { plasma.client.Fake } {
        let url = "https://forecast.example.test/today"
        plasma.client.Stub.on(.Get, url, 503, "Try again")
        let req = plasma.client.Request.get(url)
        let .Ok(reply) = plasma.client.fetch(req) else { assert false; return }
        assert reply.status == 503 && !reply.ok()
        assert reply.text() == "Try again"

        let slow = "https://forecast.example.test/tomorrow"
        plasma.client.Stub.timeout(.Get, slow)
        assert plasma.client.fetch(plasma.client.Request.get(slow)) is .Err(.Timeout)
    }
}
```

Try `?places=sydney,sydney`, then `?places=unknown`. Both requests restore Sydney and include an error. Visitors can choose at most four different catalogue entries.

To try the public Open-Meteo service during development, stop the server and run this optional command.

```sh
WEATHER_OFFLINE=0 plasma dev
```

A live result is cached for ten minutes. A failed or incomplete response uses the snapshot and waits one minute before retrying. Check for `live` or `fallback` in the API. Restart the development server without the environment setting to return to saved forecasts. Sydney can change its mind about the weather. The tests would prefer some notice.

## Render the forecast

```sh
plasma lesson 3
plasma dev
```

Open `/` with browser scripting disabled. The first HTML response already contains Sydney, **23°**, the next 24 hours and the seven-day forecast. Check that the current temperature rounds up from 22.5°C.

<!-- screenshot hours -->

The JSON endpoint and the document share one model. `cirrus/pages.blood` picks its representation. `cirrus/view.blood` turns each place into a card, then inserts the cards into `shared/shell.html`. Plasma escapes text before substitution and never parses inserted text as a second template.

Find `fields.text("ids", ids)` and `fields.trusted("cards", move cards)` in the view. Use `text` for a value that belongs inside an element or quoted attribute. Reserve `trusted` for markup you have built with all dynamic text already escaped. The `move` passes ownership of the finished card markup to the template.

Open `shared/place.html` and add a short word before the city name inside the heading. The development page reloads when the template changes. Restore the file. Try an unknown template field and check the error, then fix it and refresh. The weather module is still empty in this lesson.

## Compare cities

```sh
plasma lesson 4
plasma dev
```

Save Sydney with the heart, search for Melbourne and save it too. Reload, open favourites, select both cities and compare. The address ends in `?places=sydney,melbourne`. Send that path to another browser and compare the cities without sharing anyone’s favourites.

<!-- screenshot compare -->

The browser module `public/weather.js` stores saved IDs under `cirrus.favourites.v1` in local storage. The selected cities belong in the URL so the server can render the same comparison on another device. Add two more cities and try selecting a fifth.

Open that comparison in a private window. Both city names should still be there. Open favourites and check that the list is empty. This separates server-rendered state from choices saved in one browser.

## Explore Sydney history

```sh
plasma lesson 5
blood pkg fetch
plasma dev
```

Lesson five adds `plasma.sqlite` and its pinned Blood driver. The first start creates `weather.sqlite` in the working directory. In `cirrus/archive.blood`, the app opens a `plasma.sqlite.Database` with foreign keys enabled and calls `transaction_immediate` to create the schema and import the observations. It checks every day from 1 January 2006 to 31 December 2025 before committing. Run with `WEATHER_DB` set to a fresh private path to keep a separate journal. Use a different path for each running server.

Open **History**. The whole range spans 7,305 days. Select February 2024, including the 29th, and apply the range. You should see 29 days, 67.8 mm of rain and 13 days with at least 1 mm. Sydney history stays the same when you compare other cities.

Try `/?from=2024-02-01&to=2024-02-29&day=2024-02-29#history`. The daily record shows a low of 21.2°C, a high of 37.6°C and 1.4 mm of rain. A reversed range or an invalid leap day restores the full archive.

<!-- screenshot archive -->

Look at `Observations.summary` in `cirrus/archive.blood`. On opening the archive, Cirrus reads the validated observations into memory in date order. It counts days with at least 1 mm of rain in the selected interval. Reopen the archive to pick up corrections to historical observations. Try the same date in both fields to confirm that the interval includes both ends.

Try a parameterised query in `cirrus/archive_tests.blood`. Run `plasma test` and then remove the example. The in-memory database keeps your journal untouched. Plasma uses the supplied clock for SQL timestamps, so the test can freeze time. The `one` method returns an optional row and reports an error for multiple rows. The `defer` closes the connection even if the test returns early.

```blood
test "one wet day in a scratch database" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed } {
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        let result = db.one("SELECT ? >= 1 AS wet", [.Real(1.4)])
        let .Ok(.Some(row)) = result else { assert false; return }
        assert row.get("wet").get()?.as_i64() == .Some(1)
    }
}
```

## Keep a weather journal

```sh
plasma lesson 6
plasma dev
```

Open the same historical day in two tabs. In the first, save **Rain after lunch**. In the other, try a different note. The second tab should offer **Reload note**. After reloading, edit or delete it.

<!-- screenshot conflict -->

Start in `cirrus/main.blood`. The server reserves a worker for small journal edits. It uses the same JSON decoder in `cirrus/notes.blood` as the ordinary handler in `cirrus/controller.blood`. Larger edits, frame requests and validation errors follow the ordinary path. To compare them, restart Cirrus with `WEATHER_NOTE_WORKER=0`.

Follow the edit to `apply_note` in `cirrus/archive.blood`. The client sends the version it read. The database checks that version during the write and returns the current record from the same transaction. Try saving the same day in two tabs. The second edit to the original version receives HTTP 409. Deleting clears the body and preserves the internal revision, so an old tab cannot overwrite a replacement note.

Each worker group can share one durable commit across waiting edits. The handler checks cancellation after waiting for the database and again before each change. A database error rolls back the group. No successful response leaves before commit. An edit can still finish after a disconnect once its change has begun. The journal and forecast cache have separate locks, so a slow forecast leaves the database available.

By default a note read can wait behind a save. Try `WEATHER_MIXED_READS=independent` to let the notes API use a second, read-only SQLite connection. Each read sees a committed snapshot, so a request that overlaps a save can still see the previous note. Pages continue using the main connection. Measure both reads and saves before choosing a setting.

Try saving `</textarea> & @@ids@@` and refresh. The note should still be plain text. These notes are shared by everyone who can reach this server, unlike browser favourites. There is no sign-in or access control in the demo.

## Build and run

```sh
plasma lesson 7
plasma test
plasma build
./bin/weather
```

This checkpoint adds `cirrus/application_tests.blood` and keeps your journal intact. Read how the test copies the saved inputs into `std.sys.MemFs`, sends a note through `router.fetch`, closes the application, then opens a second instance against the same in-memory filesystem. Even after a delete and a fresh save, the old revision must receive HTTP 409.

The build produces a standalone executable. Open the server’s address and check that your comparison, history and journal work.

For a separate local deployment, stop the server and copy only the executable and the runtime inputs into a fresh directory. Run the executable there. The new copy creates a separate database on first use.

```sh
demo="$(mktemp -d)"
cp bin/weather "$demo/"
cp -R data public shared "$demo/"
cd "$demo"
./weather
```

To share the demo with your phone on a trusted network, set `HOST=0.0.0.0` before starting the server. Visit the computer’s LAN address on port `8055` or the port you chose. The app defaults to loopback. Stop it when the review is over.

### Weather data

Plasma’s code licence is in `licenses/Plasma.txt`. Keep the notices in `licenses/` with the framework when distributing your app. Choose your own licence for code you write. The tutorial screenshots and generated Sydney Harbour illustration are separate from the code licence. Replace them with your own artwork before publishing a derivative app unless you have permission to reuse them.

Weather data by [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Sydney CSV and database adapt [ERA5 hourly data](https://doi.org/10.24381/cds.adbb2d47) from the Copernicus Climate Change Service using the [Open-Meteo Weather API](https://doi.org/10.5281/zenodo.7970649). The archive contains gridded estimates. Check the [provider terms](https://open-meteo.com/en/terms) before enabling live requests.
