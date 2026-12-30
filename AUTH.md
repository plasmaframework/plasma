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

## Compose separate providers

Build an ordered list with `AuthProviders.new`. Each bearer or API key provider has its own verifier. A custom provider can explicitly abstain, identify the caller, challenge or record a failure. The first decision ends the search. Provider names must be unique. The configuration checks header names, scheme names and challenges before running any provider.

Use `providers.authenticate(mut request)` for stateless providers. Inside a [value session](SESSIONS.md#store-general-session-values) use `providers.authenticate_session(mut request, mut session)`. A session provider reads a JSON value and verifies it against the application. A missing or null value abstains. Zero and false reach the verifier. The optional invalidation callback receives the same session when verification returns no identity. Missing session middleware is an error if the chain reaches a session provider.

Use `req.require_auth_checked` for a denial handler that can fail. It receives the request and recorded state. An explicit response challenge wins over a provider challenge. Handle errors before dispatching a protected action. A failed lookup provides no identity. The shorter `authenticate` and `require_auth_with` methods still translate configuration errors into a 500 response.

For a form login, `req.verify_credentials_checked` calls the parser and then the verifier. Either callback can return an application error. Call `session.complete_auth()` on a successful sign-in to rotate the identifier and mark its predecessor for deletion. Keep authorisation checks on every protected operation. The [generated provider example](tests/auth_providers.blood.in) uses synthetic decisions for comparison.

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

The contract stores an ID, CSRF proof, subject, scope and one text notice. It retains the existing [cookie format and key rotation](SESSIONS.md#configure-the-server). Use [value sessions](SESSIONS.md#store-general-session-values) for structured state and external sign-in. Account management, authorisation and throttling remain application concerns.

## External sign-in

Construct an `OAuthProvider` with an `OAuthService` and `OAuthOptions`. Services cover GitHub, Facebook, Google, X, Auth0, Microsoft, Okta and a configurable OIDC issuer. Supply the client ID, secret and HTTPS callback URL from trusted server configuration. Override scopes with a list. OIDC also accepts extra authorisation parameters, explicit metadata, a discovery URL and a profile mapper. See the [offline example](tests/external_auth.blood.in) for registration and callback code.

Use `ValueSessions.handle` with server-side storage. A signed, readable cookie is unsuitable for a private verifier. The server supplies the HTTP client, clock and operating system randomness. The [test client](tests/external_auth.py) intercepts **every** provider call in memory. Real providers require appropriate TLS roots and a deployment review. The development compiler and its TLS implementation remain unaudited.

1. Start with `provider.start(mut session, return_to)`. The response redirects the browser. Only a local destination survives normalisation. A fresh transaction stores the provider name, state, verifier and return destination under `__auth`. Use a distinct application key for independent login flows. The challenge uses [S256](https://www.rfc-editor.org/rfc/rfc7636.html#section-4.2) with a [transaction-specific verifier](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1).
2. On the callback use `provider.finish(mut session, request)` with the same key. The transaction is consumed before any exchange. **Convert failures into a generic response inside the session handler** so the consumed transaction is saved. Returning an error from the handler discards session changes. Keep provider diagnostics, codes, tokens and query strings out of user responses and logs. Serialise competing updates to the same session in the application store.
3. Identify an external account by the configured provider and account ID. The OIDC adapter reads the subject from UserInfo. It carries the ID token as opaque data and performs no ID-token verification. Never use that field as an authenticated claim. Decide whether to allow the account, then call `session.complete_auth()` and save the local identity. Use the returned local destination or a fixed fallback.
4. When supported, call `provider.refresh(tokens)` on the server. A partial refresh keeps existing optional token fields. The application owns token storage and expiry. Use the lower-level `session.start_external_auth` and `session.finish_external_auth` callbacks for custom providers.

The client uses one bounded HTTP request per exchange, with no automatic redirect. Discovery caches successful metadata on the provider instance. Recreate the instance to reload metadata. Provider endpoints must use HTTPS. Discovered issuers are checked against [the configured issuer](https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderConfigValidation). The built-in Microsoft shared tenants recognise their tenant placeholder. The configured discovery source is trusted to nominate the token and profile hosts. The caller must supply trusted configuration.

The [provider comparison](tests/external_auth.py) checks redirects, callback errors, transaction removal, S256, exact form submissions, profile requests, verified email selection, discovery, custom scopes, profile mapping, missing claims and refresh. The [native tests](runtime/external_auth_tests.blood) also cover failed discovery, repeated entropy and signed session persistence across callback success and refusal.

## Check browser origins

Build the guard at startup with `plasma.CrossOriginProtection.new("https://app.example")`. Handle a configuration error before serving. Add the resulting policy with `chain.add(.CrossOrigin(move policy))` for all requests or supply a route name as the second argument. A handler can also inspect `policy.check(req)` or return the response from `policy.guard(req)` on denial.

The guard checks the transport method, including after a form override. It allows GET, HEAD and OPTIONS. For other methods it accepts `Sec-Fetch-Site` values of `same-origin` or `none`. Other non-empty values require an explicit exemption. Without that signal it accepts requests with no Origin or an Origin whose host and non-default port match the configured public host. The fallback ignores the scheme. Use the actual public origin in configuration. Forwarding headers never select the trusted host.

The second argument is a `plasma.CopOptions` value. Use `trusted_origins` for exact origin exceptions. `insecure_bypass_patterns` disables this check on matching paths. An optional method narrows a rule. For example, `POST /events/{id}` matches one segment, `/events/` includes descendants and `/events/{tail...}` includes the root without a trailing slash. Only use exceptions on endpoints with independent protection. An `on_deny` callback receives a `plasma.CopFailure`, the request and a mutable 403 response. The reason distinguishes a Fetch Metadata refusal from the older Origin check.

Plasma restricts origin configuration to serialised HTTP and HTTPS origins without paths, query strings or fragments. A malformed Origin cannot earn an origin exception. It refuses ambiguous path exemptions and repeated signal fields. The [comparison](tests/origins.py) checks these differences from Remix. Keep [session and CSRF checks](SESSIONS.md#protect-a-handler) on authenticated forms. Missing browser signals are allowed by this guard.

## Cross-origin requests

`plasma.Cors {}` shares nothing by default. Supply exact serialised HTTP or HTTPS origins in `origins`. Use `["*"]` explicitly for public, credential-free access. Wildcards with `credentials: true` are rejected. The pinned reference defaults to public access. Plasma requires explicit opt-in.

An unlisted origin on a regular request reaches the handler without a CORS grant. CORS controls whether a browser may expose the response. It does not authenticate the caller or relax the origin and CSRF checks on session writes.

For an OPTIONS request with `Access-Control-Request-Method`, an unlisted origin gets 403. A missing origin gets an empty response without a grant. Allowed preflights advertise `methods` and either fixed `allowed_headers` or the validated requested headers. The browser checks the advertised list, including when the requested method is absent from it. Choose 204 or 200 with `preflight_status`. Set `preflight_continue` to let the normal route answer instead. Use `exposed_headers` for actual responses, `max_age` for preflight caching and `private_network` only when needed. Applicable `Vary` fields merge with the handler's existing values.

For dynamic decisions add `.CorsWith(policy, resolvers)`. Build `plasma.CorsResolvers` on each worker. Its `resolve_origin` callback receives the origin string and the request. Return `.Deny`, `.Reflect` for a validated requesting origin, `.Public` for a credential-free wildcard, or `.Fixed(origin)` for a particular serialised origin. The callback replaces the static origins. Its counterpart `resolve_headers` receives the preflight request. Return `.Some(names)` for a list, `.Some([])` to omit the grant or `.None` to reflect validated requested headers. This decision varies on Access-Control-Request-Headers, including when the field was absent.

Keep the static settings on the shared `plasma.Cors` value. Configuring both a callback and its corresponding static list fails closed. Choose origins using application policy. Reflecting every caller on a credentialed route would make the response readable by any requesting site.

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

The outer policy selects the encoding. Use `nonce_format: .Base64` to match the Fetch adapter’s 16 random bytes with standard Base64 padding. The default `.Hex` uses 32 random bytes. Nested scopes reuse the same nonce. The default response filter covers `text/html` including error pages. Supply `filter: .Some(predicate)` to choose other responses. A 304 always skips policy emission. Existing policies remain in force. `report_only_policy` adds a report-only header, and `reporting_endpoints` merges named `plasma.Param` entries with existing endpoints. Malformed templates fail before rendering. An unavailable random source returns 503. The API supports static policy strings with nonce substitution.

For large multipart bodies, apply [the upload access checks](UPLOADS.md#check-access-before-receipt-and-again-before-a-write) before accepting the body and again before persisting it.

### Vary a policy and share a document nonce

`plasma.Csp` accepts `configure` and `configure_report` callbacks. Each receives the request, the document nonce and a mutable [policy field](HEADERS.md). The field starts with the configured directives. Use `set` to add or replace a directive. Return false on failure to stop rendering. Both callbacks run before the handler. The response filter runs afterwards. A 304 never gains policy headers.

When a child handler renders into the current document, use `router.fetch_document_child(parent, move child, chain, cancelled, handle)`. The new request gets the parent's nonce if one exists. Its form, route parameters and other request context start afresh. Ordinary `fetch_child` and wire requests never inherit the document nonce. The [policy comparison](tests/policies.blood.in) exercises both paths.

## Reproduce the checks

[Install the development dependencies](CONTRIBUTING.md) and run from the checkout root with the pinned Blood packages already cached.

```sh
blood run plasmac.main -- bundle
python3 -B tests/auth.py
```

Add `--browsers` to the Python command with Playwright installed to exercise script execution and cross-origin access in Chromium, Firefox and WebKit on two local ports.

The [driver](tests/auth.py) checks these excerpts against the application source, generates and builds a fresh SQLite project, and sends real HTTP requests over loopback. The [locked Remix 3.5.0 comparison](framework/parity/blood-auth.mjs) checks 45 authentication, CORS and CSP outcomes and 15 session outcomes. It compares selected headers, statuses, bodies and lifecycle transitions, normalising random nonces. The generated app additionally checks expiry, restart, transactional failures, concurrent notice reads and agreement between the HTML and header nonces. The comparison does not establish interchangeable cookie bytes, proxy behaviour or complete provider parity.
