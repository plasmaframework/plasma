---
name: plasma-routes
description: Implement and test named routes, HTML or JSON responses, native form actions and request middleware in Plasma apps written in Blood.
license: MIT
---

# Build a request handler

Locate the router and the layer implementing `plasma.WorkerApp` or `plasma.App` in the entry package named by `plasma.json`. Keep app behaviour there. Plasma uses Blood route declarations. Remix 3.5 is a behavioural reference. Check the APIs in the installed Plasma version before using a feature.

## Match and link the same URL

Use `/items/:id(.:format)` for optional extensions. An unescaped dot ends a capture. Keep optional separators inside their group. Use `routes.href` with named parameters and optional ordered search pairs. Test matching, the generated URL, a wrong method and a missing parameter. For a static file, register a fixed path with `routes.asset`. Use `plasma.FileOptions { cache_control: "no-cache" }` only for resources suitable for browser storage. Keep personalised data private.

For a partial page, mark the link or form with `data-plasma-nav` and `data-plasma-target`. Return the fragment for the matching `req.frame_target()` and a full document for ordinary visits. Include both `X-Plasma-Frame` and `X-Plasma-Target` in `Vary`. Keep navigation optional. Test a 422, Back, and the form without JavaScript.

## One route at a time

In the default starter, add `routes.add("GET", "/health", "health")` inside `router()`. Inside `Welcome.respond`, before rendering the greeting, add `if req.route == "health" { return plasma.text("ok") }`. Keep the original routes. A test in `app/health_tests.blood` can exercise the dispatcher without a socket.

```blood
namespace app

test "the health endpoint accepts reads only" {
    provide { std.sys.Fs.Empty, Welcome, plasma.Local } {
        let routes = router()
        let reply = routes.fetch(plasma.Request.new("GET", "/health"))
        assert reply.status == 200 && reply.body_text() == "ok"
        assert routes.fetch(plasma.Request.new("POST", "/health")).status == 405
        assert routes.fetch(plasma.Request.new("GET", "/health/missing")).status == 404
    }
}
```

Run `plasma test`. For dynamic routes, read `req.param("id")` and `req.query("q")`. Generate URLs with `routes.href` and named `plasma.Param` values. Give each page its own URL and verify a direct load.

## Rendering and actions

- Return `plasma.json(value)` for `std.Json` data. For HTML, bind user values with `HtmlFields.text` or `plasma.escape_html`. Reserve `trusted` for safe rendered markup. Finish a whole document with `plasma.html(plasma.render_document(move page))`.
- Inside a group named `items`, `items.form("/:id/edit", "edit")` registers `items.edit.index` for GET and `items.edit.action` for POST. Use ordinary HTML forms. A URL-encoded POST works with browser JavaScript disabled.
- Read `req.form_data()`. Use `required`, `optional`, `integer` and `choice`. Keep submitted values and show field issues with status 422. After a successful write return `routes.redirect("items.show", params, 303)` for a registered destination.
- Inside a matched handler, wrap per-request state with `plasma.Context.new` and `through`. Use `with_form` with `plasma.FormOptions { strict: true }` to return 415 for unsupported media types. The current reader handles URL-encoded text only.

Test the result, status, Location header and rejected writes. Check the form in a browser as well as in memory. See the [framework examples](https://github.com/plasmaframework/plasma/blob/main/site/docs.md#forms-and-actions) for complete form and middleware tests.

## Share a control

For a small shared record, authorise the request, validate `req.action_revision()` and compare the revision inside the write transaction. Return `plasma.action_snapshot` with status 409 on a conflict. Publish the new revision through `plasma.Events` only after committing. Test a stale write, an interrupted event stream and two browsers receiving the same revision. Keep a snapshot route for initial reads and gaps. Never use a channel name or a QR code as proof of access.
