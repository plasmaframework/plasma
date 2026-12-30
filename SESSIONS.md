# Signed sessions and protected writes

Use a signed cookie to select a server-side record. The browser receives a random session identifier and a separate CSRF token. The database holds the authenticated user, workspace, expiry, token and an optional one-use message. The application decides who can sign in and which operations each member can perform.

The [runnable login server](tests/sessions.blood.in) shows a complete flow with two independently configured accounts. Its [test driver](tests/sessions.py) creates disposable credentials, submits forms, races two sign-ins, checks protected writes in SQLite and logs out. It binds only to loopback. Keep your application's account provider, credential handling, throttling and authorisation rules separate.

## Configure the server

Start with `plasma new portal --sqlite`. Use `std.sys.Host` for the clock and random source. A worker that issues sessions needs `std.sys.Random` alongside `std.sys.Clock` and `std.sys.Fs`. Run `db.install_sessions()?` once at startup. It creates the `plasma_sessions` table and its expiry index, or checks an existing installation. Treat a configuration or storage failure as an error. Never fall back to anonymous access when authentication is required.

Create the policy once with a trusted public origin, an application-specific secret from a secret store and a lifetime in seconds. For example, `plasma.SessionPolicy.new("https://notes.example", secret, 3600)?`. Generate at least 32 random bytes for the secret and store them as text, such as 64 hex digits. The constructor checks the supplied text length. The caller is responsible for its randomness. Keep credentials, cookies, CSRF tokens and the database outside logs and public files.

* Use a canonical origin without a trailing slash, path, query, credentials or default port. Include a non-default port. Explicit loopback HTTP is limited to `127.0.0.1`, `[::1]` and `localhost`. Keep that listener on loopback.
* For HTTPS, terminate TLS at the trusted proxy, preserve the public `Host` and keep the backend private. Check `policy.accepts_host(req)` before issuing a challenge. Forwarded headers never select the trusted origin.
* Choose a fixed lifetime from 1 to 31,536,000 seconds. Use `policy.ttl_seconds()` for the record. Both the signed cookie and the live record expire, even if a client ignores `Max-Age`. Reads do not extend the lifetime. Creating a session removes expired rows.
* To rotate keys, configure the new policy, then call `policy.accept_previous(old_secret)?` during the transition. Only the new key signs cookies. Configure the next deployment without the previous key to reject its cookies. Omit the transition if that key was compromised.

## Issue a challenge and rotate at login

Create an anonymous record with empty user and workspace fields. Return the CSRF token in the response body and keep the identifier in an HTTP-only cookie. A returning client with a live session can reuse its existing challenge. Issue a fresh pair after successful authentication or a privilege change. Supply the previous live record's ID to replace it atomically. Use independent calls to `plasma.session_token()` for each value.

```blood
@derive(std.Json)
struct SessionChallenge { csrf: str }

fn issue_challenge(mut db: plasma.sqlite.Database, policy: plasma.SessionPolicy,
                   old_id: str, user: str, workspace: str) -> Result<plasma.Response, str>
    needs { std.sys.Fs, std.sys.Clock, std.sys.Random } {
    let id = plasma.session_token()?
    let csrf = plasma.session_token()?
    let reply = plasma.json(SessionChallenge { csrf: csrf.clone() })
    if !policy.set_cookie(mut reply, id) { return .Err("Session cookie unavailable") }
    db.replace_session(plasma.sqlite.SessionChange {
        old_id: old_id.clone(), id, user: user.clone(), workspace: workspace.clone(),
        csrf, ttl_seconds: policy.ttl_seconds(),
    })?
    .Ok(move reply)
}
```

Call this function with empty strings for a new guest. For a login POST, first validate the guest session and CSRF token, then verify the credentials with your account provider. Derive the user and workspace from the verified account. Never accept either field as an authorisation grant from a submitted form. Send the response only after the transaction succeeds. A collision or failed write rolls back the replacement.

HTTPS uses `__Host-plasma` with `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/` and no Domain. Local HTTP uses `plasma-local` without Secure. Signing uses Blood's `http.Cookie` helpers. The encoded payload contains the public origin, issue time, expiry and ID. Signing does not conceal these values. Setting or clearing the cookie applies `Cache-Control: no-store` and preserves unrelated cookies on separate lines. Use `res.headers("Set-Cookie")` to read all of them.

## Protect a handler

Run the following checks in the worker before dispatching an operation. Keep the request mutable to bind the configured origin for [JSON actions](JSON-ACTIONS.md) and [form actions](ACTIONS.md).

1. Read `policy.session_id(req)`. Reject an absent or invalid cookie with 401. Call `db.request_session(id)?` once for the request. Return 401 for `.None` and use `current.record` from `.Some(current)` below. A signed cookie alone cannot establish that the user is still signed in.
2. Call `policy.guard(mut req, record.id, record.csrf)`. Return its response immediately when present. The guard checks the selected cookie and calls `policy.check_csrf`. It binds the configured origin for downstream action readers. Calling `policy.bind(mut req)` alone changes the origin check without authenticating the request.
3. Allow a guest only on routes such as the login POST. For protected work, resolve `record.user` against the current account directory. Check `record.member(workspace)` and the current permission for the resource and action. Reject a missing or revoked grant. For a protected write, recheck the live session and membership in the same transaction as the change.
4. Keep personalised responses out of shared caches. The standard router defaults to `no-store` when no cache policy was set.

Both the original and effective methods must be GET, HEAD or OPTIONS to skip CSRF validation. Keep those methods free of application writes. Other methods require one matching `Origin`, a matching public `Host` and an exact token. When present, `Sec-Fetch-Site` must be `same-origin`. A missing origin, ambiguous fields, a cross-site signal or an invalid token fails the check. The guard returns 401 for an invalid cookie and 403 for a failed CSRF check.

Send exactly one `X-CSRF-Token` header or one `_csrf` text field. URL-encoded forms are read directly. Parse multipart forms with the existing upload middleware before checking the token. Keep the token out of URLs. For a same-origin browser write, take `csrf` from the latest successful challenge or login response.

```js
const response = await fetch('/write', {
  method: 'POST',
  mode: 'same-origin',
  credentials: 'same-origin',
  headers: { 'X-CSRF-Token': csrf }
})
```

Use `db.flash_session(id, text)?` to store a single notice of up to 4,096 bytes. Choose how to deliver it.

* For the next request, use `db.request_session(id)?` before dispatch. The loader returns the live record and its notice together. Keep `current.notice` for the whole request. The loader consumes the notice even when the route ignores it or returns a refusal. With no pending notice it performs one read without acquiring a write lock.
* For a specific destination, use `db.session(id)?` to load just the record on each request. At the destination call `db.take_session_flash(id)?` to read and clear the notice.

Both forms consume a notice atomically. A later request receives an empty string. Rolling back an enclosing transaction restores the notice. Rotation discards the old session’s notice.

For logout, guard a POST, prepare a response with `policy.clear_cookie(mut reply)`, then call `db.delete_session(record.id)?` before returning it. Check the boolean result when setting or clearing a cookie. A failed operation must never report a successful logout. Clearing uses an empty value and `Max-Age=0`. Deleting the row prevents replay of a saved cookie.

For further guidance, see OWASP on [session renewal](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [CSRF tokens](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html), and MDN on [cookie prefixes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).

## Reproduce the comparison

After [installing the development dependencies and rebuilding the CLI](CONTRIBUTING.md), run these commands from the checkout root.

```sh
blood test runtime sqlite -k session
python3 tests/sessions.py
```

The [Remix 3.5.0 oracle](framework/parity/blood-sessions.mjs) uses the pinned cookie, memory session storage, router, form, authentication and CSRF middleware. It compares 28 observable outcomes, including 15 refusals. The cases cover guest access, login by form and header, invalid credentials, wrong origin and token, rotation, one-shot notice, isolation, tampering, key changes, logout and expiry. The [notice comparison](framework/parity/blood-session-notices.mjs) adds eight observations, including one refusal. It checks immediate delivery, one-shot consumption and an intervening successful or refused write.

The [shared-store comparison](framework/parity/blood-session-replicas.mjs) checks 18 more outcomes, including four refusals after logout. Two independent Remix routers use the pinned file adapter with the same temporary directory. Two processes running the generated Plasma server use the same local SQLite file, origin and signing key. The test repeats with a rollback journal and with WAL. A client can start on one process, finish signing in on the other and read its notice once. The surviving process and a restarted process both refuse the next visit after logout. The comparison excludes writes already running when logout starts. Separate SQLite failures during notice consumption and logout leave the row intact for a retry on the other process.

Overlapping reads are a documented difference. In the Remix test, one handler pauses after loading the notice while the second request finishes. Both handlers see the notice before their respective saves. In Plasma, a separate SQLite writer holds the lock until both HTTP clients send their requests. One request receives the notice and the other receives an empty string. Both application processes then see an empty string. This check covers two local processes sharing one database file. It does not test remote filesystems or database replication.

Plasma uses a fixed identity and scope record, a single text notice and SQLite persistence. The pinned logout empties the cookie while retaining its configured lifetime. Plasma also expires it immediately. The comparison does not establish compatible cookie bytes, general-purpose session data, interchangeable stores, other authentication schemes or complete middleware parity.

Additional Plasma checks exercise startup errors, conflicting headers, concurrent sign-ins, a changed workspace grant, account revocation and the persisted write. The wire test sends a configured HTTPS origin and public Host to a private HTTP listener. Chromium, Firefox and WebKit exercise the HTTP-only loopback cookie, rotation, a protected write, client isolation and logout. These checks do not exercise a deployed TLS proxy.

## Store general session values

Use `plasma.ValueSession` for JSON values such as a sort order or a one-request notice. Keep authenticated identities, authorisation, revocation and their CSRF tokens on the dedicated policy above. The [generated consumer](tests/value_sessions.blood.in) runs the same request sequences with three independent `plasma.ValueStorage` layers.

1. Supply `std.sys.Random` and one storage layer at the application boundary. Call `plasma.ValueStorage.read(verified)?` for each request. Supply `.None` for a new visitor. Only pass `.Some(text)` after signature and expiry verification.
2. Use `has` and `get` for values. `set(name, value)?` accepts JSON data. A null value or `unset(name)?` removes a regular entry. `flash(name, value)?` sets a value for the **next** request. The arriving flash stays readable throughout this request. A regular entry wins when both have the same name. Both count towards `size()`.
3. Use `regenerate_id(true)?` to replace the original record on save. Omitting the flag keeps the old record. `destroy()` clears visible state and disables further edits. Storage failures must reach the caller.
4. Call `plasma.ValueStorage.save(session)?` before committing the response, even when the handler only read a notice. `.None` leaves the browser alone. `.Some("")` clears its value. Sign any other result before sending it. Incoming flash makes the session dirty so the next save consumes it. Two overlapping readers can see the same notice.

`ValueStorage.Memory(options, capacity)` shares a bounded map within the layer. A full store refuses new records and allows replacement of an existing record. `ValueStorage.Files(directory)` accepts `SessionDirectory.open(path, options)?` in an application-owned private tree outside public files. Records use the same digest paths and two JSON objects as the pinned file adapter. Staged replacements request owner-only permissions even for an imported file. For a deliberately shared directory, use `SessionDirectory.open(path, options, .Preserve)?` to retain the nine existing POSIX mode bits. New records still request 0600. The store rejects linked records. Use `std.sys.Clock` alongside the filesystem and randomness services. Windows sharing conflicts on replacement and removal use up to seven delays from 10 to 640 milliseconds. The Linux tests exercise the delay policy separately from real POSIX replacements. They supply no Windows filesystem result. A single file replacement is atomic. A rotation involving two files is not a transaction. Arrange separate expiry and reclamation of server records.

`ValueStorageOptions {}` defaults to 1 MiB per record and a fresh ID on a miss. Restrict `.PreserveVerified` to trusted identifiers. `ValueStorage.VerifiedCookie(max_bytes)` is a client-held payload codec. It needs `LogOutput` to warn about attempted revocation without printing the ID. The limit applies to the raw payload. Allow extra space for encoding, signature and attributes. Clients can read or replay earlier state. Keep secrets and access decisions out of this store.

## Protect value session forms

Use `plasma.Csrf.new("https://app.example")?` for a synchroniser token on a general value session, for example a visitor’s cart. Construct the policy on the worker with the same canonical public origin as `ValueSessions`. Parse form data before calling the middleware. Inside `sessions.handle(req) { inner, mut state => ... }`, call `csrf.guard(inner, mut state)?` and return any response immediately. On a GET, `csrf.token(mut state)?` reads or issues a 32-byte random token encoded as 64 lowercase hexadecimal characters. Send it in a hidden `_csrf` field or a configured header. Keep responses containing the value out of shared caches. The [signed round trip](runtime/csrf_tests.blood) shows the call order and failure handling.

The guard checks the configured Host and exempts an unchanged GET, HEAD or OPTIONS. Keep these methods free of mutations. It checks Origin first, then the origin of Referer. Absent provenance requires `allow_missing_origin: true`, and malformed or repeated origin fields are refused. An explicit list of serialised origins or a per-request `resolve_origin` callback replaces the same-origin comparison. The ordered header names are `X-CSRF-Token`, `X-XSRF-Token` and `Csrf-Token`. The first non-empty value wins, followed by the first parsed form field. A custom `resolve_value` replaces extraction. Both callbacks can propagate an error. `on_error` can return an application-specific response.

Reserve the token key for the guard. When changing privileges, regenerate the session ID with deletion of the old record and call `csrf.rotate(mut state)?` before returning a new token. A failed random read or repeated token fails the operation. Use server-side storage when revocation matters. An unaided signed cookie cannot invalidate an earlier copy. Keep the stricter `SessionPolicy` checks for the identity store and check resource permissions on every action.

## Exchange signed cookie values

For a standalone cookie, use `plasma.CookieCodec.new(name, properties, keys)?`. The first key signs new values. Later keys verify older values. Supply distinct high-entropy keys of 32 to 4,096 bytes. An empty list selects an unsigned cookie for public preferences. The defaults are path `/`, SameSite Lax and UTF-8 encoded as Base64. `CookieCoders` optionally supplies application-specific converters. Signing uses Blood's HMAC-SHA-256 over the encoded value. It provides no confidentiality.

`codec.parse(req.header("Cookie"))` returns an optional value. A missing, malformed or unverifiable value is absent. An empty value is the deletion marker. `codec.serialize(value, overrides)?` constructs one Set-Cookie line. Override fields apply to this write only. Append the line to the response to preserve other cookies. Rotation, expiry and cross-reading are exercised in the [consumer](tests/cookies.blood.in).

For general state, configure `plasma.ValueSessions.new(codec, "https://app.example")?` once with a signed codec, a trusted origin and `plasma.LogOutput`. Supply the chosen `ValueStorage` layer, clock and random source to `middleware.handle(req) { inner, mut values => … }`. Use the inner request for subsequent middleware and return a `Result<plasma.Response, str>`. The handler can update the session in place. Returning an error skips the save. A replaced or duplicate session, unexpected Host, repeated cookie name or final field over 4,096 bytes fails the request.

Secure defaults to the configured scheme. HTTP is limited to loopback. HttpOnly defaults to true. Explicitly turning it off emits a warning. Keep both flags enabled on a public site. `max_age`, when supplied in seconds, takes precedence over `expires`. The middleware signs the absolute expiry inside the payload and checks it before reading the store. The signed format does not include the hostname or cookie name. Reserve a key set for this one cookie and origin. Use `SessionPolicy` for authentication.

## Share a session cache

Use `ValueStorage.Redis` or `ValueStorage.Memcache` for general records shared by multiple workers. These stores can evict records before their configured lifetime. A miss, unavailable cache and invalid record have different outcomes. A miss follows `ValueStorageOptions.unknown`. The other two return errors. Neither store makes a read followed by a write atomic. Keep authoritative access checks and one-time operations in a transactional database.

- Resolve `SessionCacheEndpoint.redis("127.0.0.1:6379")?` during application setup. Provide `RedisSessionClient.Tcp(endpoint)`, construct `RedisSessions.new("notes:", .Some(600.0))?` and provide `ValueStorage.Redis(config)` inside that scope. The default prefix is `session:`. Without a lifetime Redis receives a plain SET. A supplied lifetime rounds down with a minimum of one second. The native client uses SETEX. A separate client can implement `RedisSessionClient` with either expiry method. When using the separate EXPIRE method, a failure after SET can leave a record without an expiry.
- Resolve `SessionCacheEndpoint.memcache("127.0.0.1:11211")?`, construct `MemcacheSessions.new(endpoint, "notes:", 600)?` and provide `ValueStorage.Memcache(config)`. The default prefix is `remix:session:`. Supply up to 186 printable ASCII bytes without spaces. The identifier is hashed before joining the prefix. Zero disables expiry and lifetimes over 30 days become absolute Unix times.
- Use a distinct prefix for each application and environment. Both built-in transports resolve a single address at setup and open one plain TCP connection per command. Use only a trusted private endpoint or local tunnel. They do not provide TLS or cache authentication. The optional timeout defaults to 5,000 ms per exchange. A failed write can have reached the server. The adapters never retry an ambiguous mutation.

The [generated application](tests/value_sessions.blood.in) shows both layers with a [disposable cache replay](tests/session_caches.py). The test starts independent loopback processes, checks expiry, cross-reads pinned records, stops both services and confirms recovery after a restart.
