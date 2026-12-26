# Reading JSON and saving a revision

Use `req.read_json<T>()` to decode a request body as a Blood type. Use `req.json_action<T>()` for a conditional POST from a browser. Both methods return a `Result` whose error is a ready-to-send `plasma.Response`. Neither consumes the request body.

## A typed action

This handler checks the incoming record and echoes it without saving. Its [runnable example](tests/json_actions.blood.in) supplies the routes and both native servers.

```blood
@derive(std.Json)
@std.Json(deny_unknown_fields)
struct Note { title: str, done: bool }

fn echo(req: plasma.Request) -> plasma.Response {
    let action = req.json_action<Note>(32_768)
    match move action {
        .Ok(input) => plasma.action_snapshot(input.revision, input.state),
        .Err(res) => move res,
    }
}
```

Send a POST with `Content-Type: application/json` and this body.

```json
{"revision":7,"state":{"title":"Trip notes","done":false}}
```

For a real edit, authorise the writer, check the application’s rules and compare `input.revision` with the stored version in the same write transaction. Return `plasma.action_snapshot(new_revision, saved)` after committing. If the versions differ, return `plasma.action_snapshot(current_revision, current, 409)` and let the editor preserve the user’s draft. See [conditional actions](ACTIONS.md) and [bound SQLite transactions](PACKAGES.md).

The outer object requires exactly one `revision` and one `state`. Their order does not matter. The decoder rejects extra members and repeated names, including names written with JSON escapes. Revision is an unsigned decimal integer from 0 to 9,007,199,254,740,991 inclusive. Strings, negative signs, fractions and exponents are rejected. A nullable state still requires an explicit `state` field.

An action must arrive by POST and remain a POST after middleware. Plasma checks the direct HTTP origin against the Host header when an Origin is present. When supplied, `Sec-Fetch-Site` must be `same-origin`. A non-browser client can omit these signals. Authorise access independently and keep development workspaces on trusted networks.

## Reading a body without the action envelope

`req.read_json<Note>()` returns `Result<Note, plasma.Response>` and leaves the method, origin and authorisation decisions to the caller. Both readers use Blood’s `std.Json` implementation for the chosen type. Derived records reject repeated recognised fields and skip unknown fields by default. Use `@std.Json(deny_unknown_fields)` on records that require a closed set of keys. For an open-ended document, `std.json.Value` retains the supplied member order and duplicates. Validate its structure and enforce the application’s duplicate-key policy before storing it.

## Bounds and errors

The router buffers the body before calling a handler. Both readers default to 8,192 bytes, as does `Router.max_body`. Raising the handler limit alone cannot raise the router’s limit. Set `routes.max_body = 32_768` during router setup for the example above and keep smaller per-route limits where possible. Both limits count the original bytes, including an optional leading UTF-8 byte order mark.

| Status | When the reader rejects a request |
| --- | --- |
| 400 | Invalid UTF-8, malformed JSON, extra documents, a type or revision error, or an invalid or repeated checked header. |
| 403 | Action with an inconsistent origin or a disallowed browser fetch signal. |
| 405 | Action with the wrong original or current method. The response includes `Allow: POST`. |
| 413 | More than the allowed number of bytes. |
| 415 | Missing or unsupported media type, parameters or content encoding. |

Readers accept `application/json` with an optional UTF-8 charset, including a quoted charset. They accept an absent content encoding or `identity`. Both check Content-Type, Content-Length and Content-Encoding for duplicate or non-ASCII entries. Actions additionally check Origin, Host and Sec-Fetch-Site. Reader errors contain a JSON `error` message and `Cache-Control: no-store`. The HTTP parser can reject malformed wire requests before these checks run.

## Reproduce the comparison

With the locked comparison packages installed and the CLI rebuilt, run these commands from the framework’s Blood directory.

```sh
blood test -k 'plasma.JSON'
python3 tests/json_actions.py
```

The [development fixture](framework/parity/blood-json-actions.mjs) calls Fetch’s `request.json()` inside a Remix 3.5.0 route after form middleware. Its status and decoded JSON agree in 15 cases through `Router.fetch`, serial HTTP and concurrent HTTP. The duplicate-key case compares the decoded result. Fetch keeps the last member while Blood’s dynamic JSON retains both on the wire. Three other cases demonstrate stricter Plasma behaviour. Plasma rejects invalid UTF-8, a text media type and an unsupported charset. Fetch replaces the invalid byte and ignores the media type and charset in this fixture.

The typed envelope, revision rules, size and origin checks are Plasma features. The [integration checks](tests/json_actions.py) exercise eight typed action inputs against all three adapters and test additional request headers and limits over HTTP.
