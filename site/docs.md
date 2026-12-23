# Plasma for Blood

Plasma is a web framework written in [Blood](https://blood-lang.org/). Use the same handler to serve a page, respond to a form or return JSON. Run it in a test without opening a socket. Compile it into a native server when you’re ready to share the app.

[Remix 3.5](https://docs.remix.run/) is the design reference. Plasma implements a growing subset of its behaviour in Blood. The browser receives standard HTML, CSS and any JavaScript you choose to send.

> **Early pre-alpha.** Plasma and Blood are experimental. Blood’s ownership checker has known gaps. Its cryptography and TLS are unaudited. Use disposable data. Do not use in production.

## Create a project

Install [Blood 0.0.19](https://github.com/anomalyco/blood/releases/tag/v0.0.19), Git and a native compiler and linker. On Apple silicon, the Xcode Command Line Tools supply the build tools. The first build downloads the pinned packages.

From a directory where you keep projects, build the CLI and add it to this terminal’s path.

```sh
git clone https://github.com/plasmaframework/plasma.git
cd plasma
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
cd ..
```

Create a small app alongside the checkout.

```sh
plasma new hello
cd hello
plasma test
plasma dev
```

Open `http://127.0.0.1:8055/hello/Plasma`. Change the greeting in `app/main.blood`, save and refresh. Plasma recompiles Blood sources and keeps the last working server if a build fails. Press Ctrl+C to stop it.

The default port is `8055`. It spells BOSS if you squint. The standards committee was unavailable. Use `plasma dev --port 8056` if it’s busy.

## Routes and URLs

The starter defines a `plasma.Router`. Give each route an HTTP method, a pattern and a name. A literal segment matches itself. A `:name` parameter matches one segment. A final `*rest` captures the remaining path.

Save this block as `app/routes_tests.blood` inside `hello`. Run `plasma test` to see a link go through the router and back.

```blood
namespace app

test "a route can build its own URL" {
    provide { std.sys.Fs.Empty, Welcome } {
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

## HTML and JSON

A Blood layer provides `plasma.App`. Its `handle` method receives a `plasma.Request` and returns a `plasma.Response`. Read a query value with `req.query("q")`, a header with `req.header("Accept")` and the buffered body with `req.body.view_of()`. The default request limit is 8 KiB.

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

Only URL-encoded text fields are supported here. File uploads and multipart parsing are still open.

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

For a form action, `ctx.with_form(plasma.FormOptions { strict: true })` makes decoded fields available as `ctx.form`. An unsupported submission returns 415 before the action runs. Middleware is synchronous and scoped to the handler. Global asynchronous middleware and cancellation remain open.

## HTTP client

Start a second project with `plasma new inventory --client --sqlite`. Use either flag alone when you only need one package. Each generated app includes the sources, tests, notices and lockfile for the selected packages.

The live client uses `plasma.client.Live`. Construct a request with `plasma.client.Request.get(url)` and call `plasma.client.fetch`. A transport failure returns `.Err`. Even a 404 is a successful exchange, so check `reply.status` or `reply.ok()` before decoding the body.

The default timeout is 60 seconds and the response limit is 8 MiB. Override `timeout_ms` and `max_response_bytes` on the request. For repeatable tests, provide `plasma.client.Fake` and register the responses you expect.

## SQLite

Use `plasma.sqlite.Database.open` with a private path or `":memory:"`. Close the connection with `defer` and bind values with `?` placeholders. Use `execute` for one statement, `one` for an optional row and `query` for a list of rows. A transaction callback commits when it returns `.Ok` and rolls back on `.Err`.

In the new `inventory` app, save this as `app/items_tests.blood` and run `plasma test`. The reply and database stay in memory.

```blood
namespace app

test "save an HTTP response in SQLite" {
    provide { std.sys.MemFs, std.sys.Clock.Fixed, plasma.client.Fake } {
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

## Testing and builds

From the root of your app, run the test suite and build the native server.

```sh
plasma test
plasma build
./bin/app
```

Use `HOST` and `PORT` to choose the listening address. The default is `127.0.0.1:8055`. Start the binary from the project root so it can find any templates and assets you registered. Keep the [licence notices](../NOTICES.md) with redistributed builds.

## Working with agents

Plasma is agent-ready out of the box. The bundled skills help your coding agent build your own app in Blood. Every `plasma new` project gets [AGENTS.md](https://github.com/plasmaframework/plasma/blob/main/tutorial/AGENTS.md.in) at the root and three [Agent Skills](https://agentskills.io/specification) under `.agents/skills/`. They travel with your project. Your global agent settings stay put.

### Start with a prompt

Install [Blood and the build tools](#create-a-project). Open the folder where you keep projects and give your agent this prompt. Swap the stock list for the first feature you want in your own tool.

```prompt
Build a small inventory tool in Blood with Plasma. Read the setup skill at https://raw.githubusercontent.com/plasmaframework/plasma/main/.agents/skills/plasma-start/SKILL.md

If the CLI is missing, build it in a separate checkout. Run plasma new stockroom --sqlite in a free location. Work inside stockroom and read its AGENTS.md.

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

[Cirrus](https://github.com/plasmaframework/cirrus) uses the HTTP client and SQLite. The [seven-lesson tutorial](../tutorial/weather.md) builds the weather app from a single route through to a journal.

[Sleeve](https://github.com/plasmaframework/album-editor) is a record collection editor. [Follow an edit](https://github.com/plasmaframework/album-editor/blob/main/TUTORIAL.md) through a form, validation and a revision-checked write, then add your own plain-text endpoint.
