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
