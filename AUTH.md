# Authentication and request policies

Use the [generated application example](tests/auth.blood.in) to try optional identity, protected routes, login and logout, CORS and content security policy. It runs on loopback with synthetic credentials and a temporary SQLite database. Plasma is a developer alpha. Blood is pre-alpha, its ownership checker has known gaps and its cryptography and TLS are unaudited. Keep this setup out of production.

## Identify a caller

Use `req.authenticate(schemes, verify)` once per request. Each scheme supplies its method name, candidate value and request to your verifier. The verifier can capture account configuration. The example uses a fixture called `check_method`. In an application, delegate verification to your account provider and recheck current membership.

```blood
fn identify(mut req: plasma.Request) -> Option<plasma.Response> {
    if req.route == "named" {
        return req.authenticate([
            .Bearer { name: "staff", header: "X-Access", scheme: "Token", challenge: "Token realm=\"notes\"" },
            .ApiKey { name: "service", header: "X-Service" },
        ], check_method)
    }
    req.authenticate([.Custom("first"), .Bearer {}, .ApiKey {}], check_method)
}
```

The built-in bearer and API key schemes read `Authorization: Bearer …` and `X-Api-Key` by default. Configure a separate name for each scheme. Missing fields and other bearer schemes allow the next method to run. Duplicate credential fields fail verification. A custom method receives an empty value and reads the request itself.

Return a `plasma.AuthDecision` from the verifier.

| Decision | Effect |
| --- | --- |
| `.Abstain` | Try the next scheme. |
| `.Success(identity)` | Record the method and a `plasma.Identity` with a stable `subject` and an optional `scope`. |
| `.Failure(reason)` | Stop and record the method and `plasma.AuthFailure`. A missing challenge inherits the bearer scheme's challenge. |
| `.Challenge(line)` | Stop and offer a challenge on a protected route. |

Return any response from `authenticate` immediately. It reports setup errors such as an empty list, duplicate names, repeated initialisation or trying a session scheme outside a loaded session. A refused credential records a failure for the next guard. It never falls through to a weaker scheme.

## Choose optional and required routes

Register the identifier after routing for the routes that need it. Add the guard only where a verified caller is mandatory. The example also installs CORS before routing so preflights can finish before authentication and ordinary errors receive the configured headers.

```blood
layer Hooks(move policy: plasma.Cors): plasma.Pipeline {
    fn middleware() -> plasma.Chain {
        let chain = plasma.Chain.new()
        chain.add(.Cors(policy.clone()))
        for name in ["optional", "required", "custom", "preserve", "named"] { chain.add(.Before(identify), name) }
        for name in ["required", "named"] { chain.add(.Before(plasma.require_auth), name) }
        chain
    }
}
```

* Before identification, `req.auth()` returns `.None`. Afterwards it contains the selected method, optional identity and optional failure. An anonymous caller has neither identity nor failure. `req.identity()` returns a verified identity only.
* `req.require_auth()` returns a 401 response for anonymous or refused callers and a 500 for missing middleware. `req.require_auth_with() { state => … }` lets the application choose a different denial response. The guard preserves an existing `WWW-Authenticate` header.
* Check authorisation for the requested resource separately. Keep failure details and credentials out of responses and logs. The comparison fixture exposes synthetic decision labels so the test can check control flow.

## Load a signed session

Generate a generic project with `plasma new portal --sqlite`. It includes the [SQLiteSessions adapter](tutorial/session_store.blood.in) in `app/session_store.blood`. Configure a trusted public origin, a signing key and a fixed lifetime as described in [Signed sessions](SESSIONS.md). Open a private database, run `db.install_sessions()` and handle any startup error before handing the connection to the worker pool.

```blood
    provide { SQLiteSessions(std.sync.Mutex.new<plasma.sqlite.Database>(move db)), Hooks(move cors), Portal(move policy) } {
        plasma.serve_pipeline(routes(), "Portal", "127.0.0.1", 0, plasma.Workers { count: 3 })
    }
```

The adapter owns and closes its connection. It holds the mutex only while reading, replacing or deleting a session. Use a non-empty scope for each signed-in account in SQLite. Anonymous records have empty subject and scope.

In the worker, call `policy.with_session(mut req, visit)` after any form middleware. The callback receives a mutable request and a mutable `plasma.Session`. The loader checks the public Host, binds the origin for actions, verifies the signed cookie and reads the live record. Writes require a live session and [CSRF proof](SESSIONS.md#protect-a-handler) even if a method override changes a POST to a GET. A missing session on a write yields 401, an invalid proof yields 403 and unavailable storage yields 503.

1. Run `req.authenticate([.Session {}], check_method)` inside the callback. The verifier receives the stored subject when present. Resolve the current account and compare its scope with `session.scope()`.
2. For a login form, `session.start()` returns the current CSRF token or stages a guest session. Send the proof only to the client that needs it. Keep it out of URLs.
3. On the protected login POST, `req.verify_credentials<Login>(credentials, verify)` calls the account verifier only when the parser returns one valid set of fields. This parser rejects repeated values.

```blood
fn credentials(req: plasma.Request) -> Option<Login> {
    if !req.has_media_type("application/x-www-form-urlencoded") { return .None }
    let form = req.form_data()
    let names = form.get_all("name")
    let codes = form.get_all("code")
    if names.len() != 1 || codes.len() != 1 { return .None }
    .Some(Login { name: names[0].clone(), code: codes[0].clone() })
}
```

4. Only after successful verification, call `session.complete_auth(identity, "Welcome")`. It stages fresh session and CSRF tokens. Return the new proof for subsequent writes. The entry identity stays fixed through the request. `session.notice()` returns the message on the next load, including when that request is refused.
5. Protect member routes with `req.require_auth()`. Run `session.destroy()` on a protected logout POST.

The loader sets `Cache-Control: no-store`, preserves unrelated cookies and rejects a second owner of the session cookie. It applies staged changes on 2xx and 3xx responses except 304. A failed store operation returns 503 without sending a new cookie. For an application write, recheck the live session and permissions within the application transaction. Session changes and independent application writes are separate transactions.

### Supply another store

Implement the [plasma.SessionStore service](runtime/session_store.blood) as a shareable layer and supply it in place of `SQLiteSessions`. The base runtime requires no database package.

* `read(id)` returns `.Ok(.None)` for an absent, revoked or expired record. Return the matching `StoredSession` for a live ID, consuming its notice atomically. Return `.Err` for storage failures.
* `replace(change)` saves `change.record` for `change.ttl_seconds`. A non-empty `change.previous` must still be live. Consume it and write the new record, including any notice, atomically. Reject duplicate IDs.
* `revoke(id)` removes the live record. Report any failure to the caller.

The contract stores an ID, CSRF proof, subject, scope and one text notice. It retains the existing [cookie format and key rotation](SESSIONS.md#configure-the-server). Arbitrary session data, OAuth or OpenID Connect flows, account management, throttling and distributed storage protocols remain application concerns.

## Cross-origin requests

`plasma.Cors {}` shares nothing by default. Supply exact serialised HTTP or HTTPS origins in `origins`. Use `["*"]` explicitly for public, credential-free access. Wildcards with `credentials: true` are rejected. The pinned reference defaults to public access. Plasma accepts static lists and requires explicit opt-in.

An unlisted origin on a regular request reaches the handler without a CORS grant. CORS controls whether a browser may expose the response. It does not authenticate the caller or relax the origin and CSRF checks on session writes.

For an OPTIONS request with `Access-Control-Request-Method`, an unlisted origin gets 403. A missing origin gets an empty response without a grant. Allowed preflights advertise `methods` and either fixed `allowed_headers` or the validated requested headers. The browser checks the advertised list, including when the requested method is absent from it. Choose 204 or 200 with `preflight_status`. Set `preflight_continue` to let the normal route answer instead. Use `exposed_headers` for actual responses, `max_age` for preflight caching and `private_network` only when needed. Applicable `Vary` fields merge with the handler's existing values.

## Apply a content security policy

Wrap the document handler with `req.with_csp`. Insert the per-request nonce in the trusted script tag and use the exact `'nonce-{nonce}'` placeholder in the static policy. Keep untrusted strings out of policy templates and raw HTML.

```blood
fn profile(mut req: plasma.Request) -> plasma.Response needs { std.sys.Random } {
    let csp = plasma.Csp { policy: "default-src 'self'; script-src 'nonce-{nonce}'" }
    req.with_csp(csp) { mut current =>
        let .Some(nonce) = current.csp_nonce() else { return plasma.text("Missing nonce", 500) }
        plasma.html("<script nonce=\"$nonce\">document.title = 'Notes'</script>")
    }
}
```

Nested scopes reuse the same nonce. The default response filter covers `text/html` including error pages. Supply `filter: .Some(predicate)` to choose other responses. A 304 always skips policy emission. Existing policies remain in force. `report_only_policy` adds a report-only header, and `reporting_endpoints` merges named `plasma.Param` entries with existing endpoints. Malformed templates fail before rendering. An unavailable random source returns 503. The API supports static policy strings with nonce substitution.

For large multipart bodies, apply [the upload access checks](UPLOADS.md#check-access-before-receipt-and-again-before-a-write) before accepting the body and again before persisting it.

## Reproduce the checks

[Install the development dependencies](CONTRIBUTING.md) and run from the checkout root with the pinned Blood packages already cached.

```sh
blood run plasmac.main -- bundle
python3 -B tests/auth.py
```

Add `--browsers` to the Python command with Playwright installed to exercise script execution and cross-origin access in Chromium, Firefox and WebKit on two local ports.

The [driver](tests/auth.py) checks these excerpts against the application source, generates and builds a fresh SQLite project, and sends real HTTP requests over loopback. The [locked Remix 3.5.0 comparison](framework/parity/blood-auth.mjs) checks 45 authentication, CORS and CSP outcomes and 15 session outcomes. It compares selected headers, statuses, bodies and lifecycle transitions, normalising random nonces. The generated app additionally checks expiry, restart, transactional failures, concurrent notice reads and agreement between the HTML and header nonces. The comparison does not establish interchangeable cookie bytes, proxy behaviour or complete provider parity.
