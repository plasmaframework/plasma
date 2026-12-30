# Mount routes and controllers

Use `Router.urls` to serve more than one hostname, match paths without case sensitivity or mount a reusable route map. Keep `Router.new` for local origin-form patterns and its stricter naming checks. Both support in-memory requests, serial HTTP and concurrent workers.

## Declare once

```blood
fn book_page(req: plasma.Request) -> plasma.Response {
    plasma.text(req.param("id") ?? "All books")
}

fn book_example() -> bool {
    let books = plasma.RouteMap.resources("/books", plasma.ResourceOptions {
        only: .Some(["index", "show"]),
    })
    let router = plasma.Router.urls(plasma.UrlRouting { secure: true })
    router.mount("https://:shop.example.org/store", "books", books)
    let chain = plasma.Chain.new()
    let actions: Vec<plasma.ControllerAction> = [
        plasma.ControllerAction { name: "index", handler: book_page },
        plasma.ControllerAction { name: "show", handler: book_page },
    ]
    if chain.controller(books, "books", move actions).is_err() { return false }
    let args = [plasma.Param { name: "shop", value: "blue" }, plasma.Param { name: "id", value: "a/b" }]
    router.validate().is_ok() &&
        router.href("books.show", args) == .Some("https://blue.example.org/store/books/a%2Fb")
}
```

Use `RouteMap.new(base)` and `add(method, pattern, name)` for custom entries. An `ANY` route accepts all methods. `RouteMap.form`, `resource` and `resources` produce a page and action, a singleton and a collection respectively. The map accepts the pinned helper’s string aliases, ignores unknown selectors and retains the original position when replacing a local key. Setting both `only` and `exclude` fails validation. Prefer distinct names. Dots separate scopes in the route catalogue. A collision between a direct action and a nested action is an error.

`parent.nest("books", books)` prefixes the child’s names and joins its patterns to the parent. Register each controller separately with its full scope. For a parent mounted as `shop`, the books controller’s scope is `shop.books`. Pass the same scope to the mount and controller for a direct map. The [URL pattern](URLS.md) supplies the path, so a scope never adds a path segment. Use `catalogue()` to inspect methods, action names and canonical patterns. Use `map.href` for a link before mounting and `router.href` for the complete link.

## Request handling

Supply the chain to `fetch` or `serve`. For `serve_pipeline`, create it inside `Pipeline.middleware` on each worker. Pass shared middleware as the fourth argument to `controller` and per-action middleware on `ControllerAction`. Global hooks run first. They may rewrite the request and seed parameters. A declared capture overrides a seed with the same name. After matching, controller hooks run before action hooks, then completed hooks unwind in reverse order. Bind every direct action in a controller. Leave a map unbound to dispatch its names through the application service when handlers need effects.

Use `chain.matcher` to inspect or filter the candidates returned by the configured matcher. Keep their registration indices and specificity order. The most specific GET can serve HEAD. An equally specific HEAD or ANY wins that tie. A method mismatch returns 405 and the allowed methods. The [generated comparison](tests/mounts.py) covers controller failures, resource options, rewrites, custom selection and all three adapters.

Configure `secure` from the deployment’s public protocol. Origin routes require one valid Host field, including on in-memory requests. Forwarding fields never set the scheme or authority. A host match selects a route only. Apply a host allowlist, authorisation and session policy independently. Local redirects still reject absolute links. The worker can admit encoded slashes in up to 16 segments. The serial adapter and in-memory router do not have that transport limit.
