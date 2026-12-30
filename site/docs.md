# Plasma for Blood

Plasma is a web framework written in [Blood](https://blood-lang.org/). Use the same handler to serve a page, respond to a form or return JSON. Run it in a test without opening a socket. Compile it into a native server when you’re ready to share the app.

[Remix 3.5](https://docs.remix.run/) is the design reference. Plasma implements a growing subset of its behaviour in Blood. The browser receives standard HTML, CSS and any JavaScript you choose to send.

> **Developer alpha.** Blood is pre-alpha. Blood’s ownership checker has known gaps. Its cryptography and TLS are unaudited. Use disposable data. Do not use in production.

For a table that visitors can filter, try [Folio with Blood Web](../tutorial/blood-web.md). This optional integration lets you render HTML in a native handler and reuse a component in a static export.

## Create a project

This guide covers Plasma v0.1.0-alpha.6. Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), Git and a native compiler and linker. On Apple silicon, use the Xcode Command Line Tools. On Debian 12 ARM64, install a C development environment, Clang 16 and LLD 16. Make sure `clang` is on your path.

On Apple silicon or Linux with glibc on ARM64 or x86_64, [download Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6). The archives are unsigned. Check the SHA-256 against `SHA256SUMS`, extract the matching archive and add the directory containing `plasma` to your `PATH`. Keep the licences with the executable.

Alternatively, build from the [tagged source](https://github.com/plasmaframework/plasma/tree/v0.1.0-alpha.6) in a fresh directory. The CLI and the tutorial reader have separate package locks.

```sh
blood --version
git clone --branch v0.1.0-alpha.6 https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
cd ..
```

Check that `plasma --version` prints `0.1.0-alpha.6`, then create a small app. Each new project records its generator version in `PLASMA_VERSION`. Run `blood pkg fetch` in the app before compiling or testing. Blood verifies the locked packages and needs network access on a fresh machine. With the pinned Git mirror cached, you can use `blood pkg fetch --offline`.

```sh
plasma --version
plasma new hello
cd hello
blood pkg fetch
plasma test
plasma dev
```

Open `http://127.0.0.1:8055/hello/Plasma`. Change the greeting in `app/main.blood` and save. Plasma recompiles Blood sources, reloads the page on success and keeps the last working server if a build fails. With JavaScript disabled, refresh manually. Press Ctrl+C to stop.

The default port is `8055`. It spells BOSS if you squint. The standards committee was unavailable. Use `plasma dev --port 8056` if it’s busy.

For a complete application, [build Folio](../tutorial/folio.md). Its eight lessons take you from a working editor to a custom template, SQLite query and progress report.

## Routes and URLs

The starter defines a `plasma.Router`. Give each route an HTTP method, a pattern and a name. A literal segment matches itself. A `:name` parameter stops at a raw dot or slash. A final `*rest` captures the remaining path. Use `/flights(/:day)/:code(.:format)` for optional dates and file extensions. The separator belongs inside the optional group.

For example, `/flights/2026-12-25/QF1.json` binds `day`, `code` and `format`. The shorter `/flights/QF1` binds only `code`. Add `?mode=map` to the declaration to require that search value. The optional third argument of `routes.href` accepts an ordered list of search parameters, including repeated names. Read the [route guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/ROUTING.md) for precedence, encoding and limits.

Save this block as `app/routes_tests.blood` inside `hello`. Run `plasma test` to see a link go through the router and back.

```blood
namespace app

test "a route can build its own URL" {
    provide { std.sys.Fs.Empty, Welcome, plasma.Local } {
        let routes = router()
        let params = [plasma.Param { name: "name", value: "Blue Sky" }]
        let .Some(path) = routes.href("greeting", params) else { assert false; return }
        assert path == "/hello/Blue%20Sky"
        let reply = routes.fetch(plasma.Request.new("GET", path))
        assert reply.status == 200
        assert reply.body_text().contains("Hello, Blue Sky")
        assert routes.fetch(plasma.Request.new("POST", path)).status == 405
    }
}
```

Use `req.route` to dispatch by name and `req.param("name")` to read the decoded value. The router checks the method before choosing a match. GET can serve HEAD, a missing path returns 404 and a known path with an unsupported method returns 405 with an Allow header.

Set `routes.default_handler = "missing"` to send unmatched requests to that action. Return `plasma.html(page, 404)` there. The default handler runs after named routes and registered assets. A known URL with an unsupported method still returns 405. The HTTP parser can reject a malformed URL with 400 before routing.

Register public files explicitly with `routes.asset("/style.css", "public/style.css", "text/css")`. Keep the file path in your code and the database outside the public directory.

The default is `no-store`. Pass `plasma.FileOptions { cache_control: "no-cache" }` as a fourth argument to let browsers store and revalidate a file. A matching ETag returns 304 without a body. Larger text files can use gzip. A client can ask for one byte range of a binary file. Already compressed Airspace observations keep their `application/gzip` media type. See the [file guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/FILES.md) for HEAD, conditions and limits.

## HTML and JSON

The starter’s `Welcome` layer provides `plasma.WorkerApp`. Its `respond` method receives a `plasma.Request` and a cancellation check, then returns a `plasma.Response`. Use `plasma.Local` alongside the worker in a test to dispatch the same request in memory. Existing `plasma.App` layers can still use `handle` with `plasma.serve`.

Read a query value with `req.query("q")`, a header with `req.header("Accept")` and the buffered body with `req.body.view_of()`. The default body limit is 8 KiB.

Use `plasma.html` for rendered markup, `plasma.text` for plain text and `plasma.json` for values that implement `std.Json`. The second argument sets the status. It defaults to 200.

Save this as `app/view_tests.blood` and run `plasma test`. A text binding escapes HTML characters in the body and in quoted attributes. Reserve `trusted` for markup you have already rendered safely.

```blood
namespace app

test "text stays text inside a page" {
    let fields = plasma.HtmlFields.new()
    fields.text("title", "Bread & butter")
    let .Ok(page) = fields.render("<h1>@@title@@</h1>") else { assert false; return }
    let reply = plasma.html(plasma.render_document(move page))
    assert reply.body_text().contains("<h1>Bread &amp; butter</h1>")
    assert plasma.error(422, "Missing title").status == 422
}
```

## Forms and actions

Use `routes.group` for related paths. Within a group, `form` pairs a GET page named `index` with a POST handler named `action` at the same URL. An ordinary HTML form can submit even when JavaScript is disabled.

Save the following as `app/form_tests.blood`. The test builds the form URL, reads the submitted title and creates a redirect after a successful save.

```blood
namespace app

test "validate a form and redirect to the saved item" {
    let routes = plasma.Router.new()
    routes.group("/items", "items") { mut items =>
        items.add("GET", "/:id", "show")
        items.form("/:id/edit", "edit")
    }
    let params = [plasma.Param { name: "id", value: "42" }]
    let .Some(url) = routes.href("items.edit.action", params) else { assert false; return }
    assert url == "/items/42/edit"
    let req = plasma.Request.new("POST", url)
    req.set_header("Content-Type", "application/x-www-form-urlencoded")
    req.set_body("title=Blue+Sky")
    let form = req.form_data()
    assert form.required("title", "a title", 80) == .Some("Blue Sky")
    let reply = routes.redirect("items.show", params, 303)
    assert reply.header("Location") == .Some("/items/42")
}
```

Use `form.get` for the first value and `form.all` for repeated names. The `required`, `integer` and `choice` checks collect errors. If `form.valid()` is false, use `form.issue(name)` and the original values to render the page with status 422. Write to storage only after validation. A 303 redirect makes the browser issue a fresh GET.

For a page and action with independent route names, use `routes.form_routes("/", plasma.FormRoutes { page: "home", action: "inspect" })`. The [Parcel starter](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/tutorial/uploads/main.blood.in) uses this pair for a file inspector.

### Show an edit immediately

For a shared control, return `plasma.action_snapshot(revision, state)` from a read route. Serve `plasma.actions_script()` as JavaScript and import `createActions` in the browser. Its optimistic callback predicts the next view while a POST is pending. Supply a component’s abort signal or dispose the store when the control goes away.

Check access in the handler, then use `req.action_revision()` to read the submitted version. Compare and write in the same transaction. Increment the revision on success. Return the current snapshot with status 409 if another browser won the race, or 422 for invalid fields. The store can then restore confirmed state and apply the remaining edits in order. In Airspace, try pausing a paired globe while offline.

### Save a document from JavaScript

Folio sends a page as JSON with the revision it was based on. `req.json_action<Page>(limit)` reads a POST containing `revision` and `state`, checks browser origin signals and decodes the state into a Blood record. A new document starts at revision zero. Set the router’s body limit as well as the handler’s limit. See [typed JSON actions](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/JSON-ACTIONS.md) for the checks and error responses. An origin check does not identify a user.

### Inspect multipart uploads

Run `plasma new parcel --uploads`, enter `parcel`, then run `blood pkg fetch` and `plasma dev`. Choose one to three sample files. Submit an empty file, then try one larger than 128 KiB to see a 413 response. The form works without JavaScript.

Use a POST form with `enctype="multipart/form-data"` and the `.Multipart` layer on the receiving route. Set a whole-body cap with `router.max_body` and separate limits with `plasma.UploadLimits`. The server buffers the request before parsing it. Read the files from `req.form.files`. Parcel displays escaped metadata and discards the contents. If you keep files, choose a private destination yourself. Never use a supplied filename as a path.

## Middleware

Create a `plasma.Context` inside a matched handler and supply the state that belongs to this request. Use `through` to wrap an action in a `plasma.Middleware` implementation. The `before` method can respond immediately. Otherwise Plasma runs the action once, then calls `after` as each scope finishes.

Save this as `app/middleware_tests.blood`. Run `plasma test` to verify that a rejected write never reaches the inner action.

```blood
namespace app

struct ReadOnly {}

impl plasma.Middleware<bool> for ReadOnly {
    fn before(_self: Self, mut ctx: plasma.Context<bool>) -> Option<plasma.Response> {
        if ctx.request.method == "POST" { return .Some(plasma.text("Read only", 403)) }
        .None
    }

    fn after(_self: Self, mut _ctx: plasma.Context<bool>, mut res: plasma.Response) {
        let _ = res.set_header("X-Mode", "preview")
    }
}

test "a guard can stop an action" {
    for method in ["GET", "POST"] {
        let ctx = plasma.Context.new(plasma.Request.new(method, "/items"), false)
        let reply = ctx.through(ReadOnly {}) { mut current =>
            current.state = true
            plasma.text("Items")
        }
        assert ctx.state == (method == "GET")
        assert reply.status == (if method == "GET" { 200 } else { 403 })
        assert reply.header("X-Mode").is_some() == ctx.state
    }
}
```

For a URL-encoded form action, `ctx.with_form(plasma.FormOptions { strict: true })` makes decoded fields available as `ctx.form`. An unsupported submission returns 415 before the action runs.

To process requests across handlers, use a `plasma.Chain` with `plasma.serve_pipeline`. Add layers in entry order. A layer that returns a response early skips the rest of the chain. The completed outer layers still run their response callbacks in reverse order. The [Albums starter](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/tutorial/albums/main.blood.in) decodes a form before applying its method override and validating the edit.

## HTTP client

Start a second project with `plasma new inventory --client --sqlite`. Enter `inventory` and run `blood pkg fetch`. Use either flag alone when you only need one package. Each generated app includes the sources, tests, notices and lockfile for the selected packages.

The live client uses `plasma.client.Live`. Construct a request with `plasma.client.Request.get(url)` and call `plasma.client.fetch`. A transport failure returns `.Err`. Even a 404 is a successful exchange, so check `reply.status` or `reply.ok()` before decoding the body.

The default timeout is 60 seconds and the response limit is 8 MiB. Override `timeout_ms` and `max_response_bytes` on the request. For repeatable tests, provide `plasma.client.Fake` and register the responses you expect.

### Load independent sources together

`plasma.client.fetch_all` accepts multiple HTTP requests. For a mix of local and remote reads, implement `plasma.Loader` and provide an application-owned `plasma.LoadCache`. Give each `plasma.Load` a server-defined key and deadline. Pass the request’s cancellation callback to `cache.load_all(jobs, cancelled, 3)` to run up to three at once. Results stay in input order. Use `load_each` for a serial callback as each result arrives.

A positive `ttl_ms` allows concurrent callers to share a successful read. Keep private responses out of a shared cache. Cancellation is cooperative, so bound network time and check for cancellation between operations. In Airspace lesson two the day, airports and connection index fail independently. Losing an index still leaves the other layers usable.

## SQLite

Use `plasma.sqlite.Database.open` with a private path or `":memory:"`. Close the connection with `defer` and bind values with `?` placeholders. Use `execute` for one statement, `one` for an optional row and `query` for a list of rows. A transaction callback commits when it returns `.Ok` and rolls back on `.Err`.

In the new `inventory` app, save this as `app/items_tests.blood` and run `plasma test`. The reply and database stay in memory.

```blood
namespace app

test "save an HTTP response in SQLite" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, std.sys.Random.Fixed, plasma.client.Fake } {
        let url = "https://supplier.example.test/items/1"
        plasma.client.Stub.on(.Get, url, 200, "Blue Sky")
        let .Ok(reply) = plasma.client.fetch(plasma.client.Request.get(url)) else {
            assert false
            return
        }
        assert reply.ok()
        let .Ok(db) = plasma.sqlite.Database.open(":memory:") else { assert false; return }
        defer plasma.sqlite.Database.close(move db)
        assert db.execute("CREATE TABLE items(title TEXT)", []).is_ok()
        assert db.execute("INSERT INTO items VALUES (?)", [.Text(reply.text())]) is .Ok(1)
        let .Ok(.Some(row)) = db.one("SELECT title FROM items", []) else { assert false; return }
        assert row.get("title").get()?.as_str() == .Some("Blue Sky")
    }
}
```

See the [package guide](https://github.com/plasmaframework/plasma/blob/main/PACKAGES.md) for concurrent requests, saving changes and recovering from a failed transaction.

### Keep the previous version

Call `db.install_revisions()` at startup. Pass the last revision you read to `db.save_document` with the collection, document ID and new JSON. The write checks the revision inside a transaction. If someone else saved first, compare their version with your draft. To undo a change, `db.restore_document` writes the earlier content as a new revision.

[Folio’s editor](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/EDITING.md) adds the search entries and backlinks in the same transaction. The [revision guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/REVISIONS.md) includes an in-memory test for two writers.

## Testing and builds

From the root of your app, run the test suite and build the native server.

```sh
plasma test
plasma build
./bin/app
```

Use `HOST` and `PORT` to choose the listening address. The default is `127.0.0.1:8055`. Use a fixed development port so the browser can reconnect after a rebuild. Start the binary from the project root so it can find any templates and assets you registered. Keep the [licence notices](../NOTICES.md) with redistributed builds.

### Concurrent requests

`plasma.serve_concurrent` uses a bounded pool so a slow lookup can leave another worker free to answer a request. The default limit is 32 requests in flight. A full pool returns 503. Check `cancelled()` after a wait and before expensive work. Disconnecting cannot undo a completed write.

### Keep several browsers up to date

Provide `plasma.Events.Memory(plasma.EventOptions {})` and run `plasma.serve_live`. Return `plasma.event_stream(req, "board")` from an authorised GET route. After committing a change and releasing any lock, publish a small snapshot with `plasma.Events.publish`. An idle listener keeps a cursor into the shared history and leaves request workers available.

On the browser, connect with `EventSource`. Apply newer revisions and ignore duplicates. On reconnect the browser sends the last event ID. If its history is gone, the server sends `reset`. Load a fresh snapshot on `open` and `reset` to catch up. Close the stream when the component leaves the page. Airspace lesson seven uses this pattern for its shared playback controls.

Folio sends the page ID and revision through a server event. A second browser fetches the new page and can combine changes to different blocks. If both people edit the same paragraph, the editor offers a comparison. The [draft module](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/DRAFTS.md) queues edits made during a save and can recover unsent changes after a reload. Recovery copies use unencrypted browser storage.

## Working with agents

Plasma is agent-ready out of the box. The bundled skills help your coding agent build your own app in Blood. Every `plasma new` project gets [AGENTS.md](https://github.com/plasmaframework/plasma/blob/main/tutorial/AGENTS.md.in) at the root and three [Agent Skills](https://agentskills.io/specification) under `.agents/skills/`. They travel with your project. Your global agent settings stay put.

### Start with a prompt

Install [Blood and the build tools](#create-a-project). Open the folder where you keep projects and give your agent this prompt. Swap the stock list for the first feature you want in your own tool.

```prompt
Build a small inventory tool in Blood with Plasma. Read the setup skill at https://raw.githubusercontent.com/plasmaframework/plasma/main/.agents/skills/plasma-start/SKILL.md

If the CLI is missing, build it in a separate checkout. Run plasma new stockroom --sqlite in a free location. Work inside stockroom, read its AGENTS.md and run blood pkg fetch.

Use plasma-routes and plasma-data. At /items, list items and add a form to save a name and quantity in SQLite. Reject a negative quantity with 422 and keep the entered values. Redirect after a successful save.

Test both cases with disposable data. Run plasma test and plasma build. Start the app locally, check /items after a reload and share the URL and test results.
```

An agent that can read URLs can also use the [plain-text guide index](web/llms.txt) to find the skills and examples.

### Start from the terminal

Build the CLI once using [Create a project](#create-a-project). From a directory where you keep projects, run these commands to start an app with both optional packages.

```sh
plasma skills list
plasma new inventory --client --sqlite
cd inventory
blood pkg fetch
plasma test
```

Open the new directory in your coding agent. Ask it to read `AGENTS.md` and use the skill that fits the task. If your tool does not discover skills automatically, point it at the file or paste the output of `plasma skills show plasma-routes`.

### Choose a skill

- [plasma-start](../.agents/skills/plasma-start/SKILL.md) covers setup, starter options, the development server and native builds.
- [plasma-routes](../.agents/skills/plasma-routes/SKILL.md) adds a working route and covers HTML, JSON, form actions and middleware.
- [plasma-data](../.agents/skills/plasma-data/SKILL.md) saves an HTTP response to SQLite and checks a failed request using a fake service.

### Give the agent a small, testable task

Try this prompt in the new project.

```prompt
Read AGENTS.md and use plasma-routes. Add GET /health returning the text ok. Keep the greeting working. Test GET, POST and a missing URL. Run plasma test and plasma build, then check the running server and report the URL and results.
```

For a second task, ask it to use `plasma-data` to store the results of a successful request in SQLite. Start with the fake client and a temporary database. Real data can wait until the tests have stopped being interesting.

### Add skills to an existing app

With the current CLI, run `plasma skills install` in the directory containing `plasma.json`. It adds missing files, keeps an existing `AGENTS.md` and stops before writing if a skill has local changes. Review the difference with `plasma skills show NAME`. If you keep your own instructions, add a link to each relevant skill there.

## Examples

### Edit a project in Folio

[Try the browser demo](https://plasmaweb.dev/studio/). Switch **Projects** to **Board**, move a card and open its title. Switch back to **Table** to see the same change in the status column. The demo stores changes in this browser. **Reset demo** brings back the sample studio.

Run `plasma new folio --workspace` or [download the Folio project](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/folio-project.zip). In the project directory run `blood pkg fetch` and `plasma dev`. Open `/tutorial` beside the app to [add a launch checklist and progress report](../tutorial/folio.md). Each lesson edits the same project.

The native workspace uses SQLite. By default, anyone who can connect can edit all its pages. The [private workspace guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/tutorial/workspace/README.md#private-workspace-on-the-native-server) covers sign-in and roles. Use disposable data on a trusted network. Choose an empty `FOLIO_DB` path outside `public/` and set `FOLIO_EMPTY=1` to start without sample pages.

### Filter projects with Blood Web

[Try the public project list](https://plasmaweb.dev/tide/folio/). Select **Done** to see **Field guide**. The list comes from four fictional records. The exported HTML contains all four, even when you can only see one.

[Add Status to Folio in five lessons](../tutorial/blood-web.md). Use the [optional integration](https://github.com/plasmaframework/plasma/tree/v0.1.0-alpha.6/integrations/blood-web) with a matching CLI and a new project. In the editor, the component loads on demand and opens the original records for editing. At `/read/projects`, a native Blood Web view renders the column headings without JavaScript. The standard starters and the browser demo stay independent of Blood Web.

### Stream a ferry board

[Harbour](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/tutorial/stream/main.blood.in) sends the first page while the wharf and timetable are still loading. The wharf starts a nested lookup for boarding access. Run it in a new directory with room for at least three Blood workers.

```sh
plasma new harbour --stream
cd harbour
blood pkg fetch
plasma dev
```

Type a trip note. Choose three adults, then two. The fare changes while the timetable, note and selection stay in place. Back restores the previous fare. Disable scripting to test the ordinary GET form and its complete page.

The server uses `req.frame_target()` to distinguish the fare fragment from the full board. The same URL supports both responses with `Vary` on the two frame headers. The [named frame guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/FRAMES.md) also covers lazy sections, targeted POST forms, validation errors and redirects.

Now reverse the route. In browsers with the Navigation API, an opted-in GET replaces the named view and updates the title. Hydration attaches the `TripNote` function to server-rendered controls. A mounted component with a matching name and key keeps its draft and selection across view changes. Change the key when switching records. Without scripting, use **View full board** to get the complete page.

In `plasma dev`, edit `public/board.css` or change the label in `public/board.js`. The stylesheet or declared component module updates in place. Save your draft before editing Blood, watched templates or ordinary scripts, which trigger a full reload. The watcher does not follow transitive imports.

To stream your own page, reserve producers with `plasma.Workers { producers: 2 }`, create a `plasma.Frames` builder and call `deferred` for each slow section. Give it a useful fallback for failed lookups. Implement `WorkerApp.frame` for the result, include a classic script serving `plasma.frame_script()` after the fallbacks and return `page.document()`. Escape dynamic values. Each response can contain up to eight frames, including nested frames.

### Try the other starters

- Run `plasma new parcel --uploads` to inspect [multipart submissions](#forms-and-actions).
- Run `plasma new library --albums` for a SQLite editor. Save the same record from two tabs to see how revision checks protect a newer edit.

In each new project, run `blood pkg fetch`, then `plasma dev`. Stop one server before starting the next on the same port.

### Follow a tutorial

[Play the one-minute tour](https://plasmaweb.dev/globe/#tour) or [build Airspace in eight lessons](../tutorial/airspace.md). Load global aircraft observations in parallel, follow a flight on the globe and share a replay across two browsers. Run `plasma new sky --airspace` to start with the complete app or add `--lesson 1` to begin with the globe. The [project ZIP](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/airspace-project.zip) contains the same finished app, including the offline guide.

[Cirrus](https://github.com/plasmaframework/cirrus) uses the HTTP client and SQLite. The [seven-lesson tutorial](../tutorial/weather.md) builds the weather app from a single route through to a journal.

[Sleeve](https://github.com/plasmaframework/album-editor) is a record collection editor. [Follow an edit](https://github.com/plasmaframework/album-editor/blob/main/TUTORIAL.md) through a form, validation and a revision-checked write, then add your own plain-text endpoint.
