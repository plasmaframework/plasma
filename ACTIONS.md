# Optimistic actions

An action edits one shared record. The browser shows the proposed change straight away. A short server transaction decides whether to keep it. A complete snapshot from another device can arrive before the HTTP reply.

## Serve a record

The [working Blood example](tests/actions_live.blood.in) uses a mutex for an in-memory record. A SQLite app can compare and update its revision inside one transaction.

1. Serve `req.actions_script()` from a GET route such as `/actions.js`. The public module can use gzip and revalidation. Keep reads and writes of application state private. Give each record its own read and write URLs.
2. Return `plasma.action_snapshot(revision, state)` for reads. The JSON has two fields, `revision` and `state`. Use one increasing, non-negative, JavaScript-safe integer per record. Keep revisions unique across restarts or start a new record.
3. Check access before reading or changing private state. On a direct HTTP server, `req.action_revision()` checks the URL-encoded POST, browser origin hints and a single decimal revision. Missing browser headers can occur on ordinary HTTP clients. The application still needs its own authorisation and CSRF checks.
4. Reject invalid input with `plasma.error(422, "Enter a value")`. If another client has already changed the record, return `plasma.action_snapshot(current, state, 409)`. On success increment the revision and return the committed snapshot. For ordinary HTML form submissions, serve a validation page or redirect after saving. The module requests JSON with `Accept: application/json`.
5. If publishing events, send the same complete record after committing, using `std.json.encode(plasma.ActionSnapshot<State> { revision, state: state.clone() })`. Subscribe only authorised readers.

## Connect a form

This example assumes the page has an ordinary `<form method="post" action="/edit">`, a field named `value`, an `output` and an element with `role="alert"`. A hidden `revision` field also enables conditional writes without scripting.

```js
import { createActions } from '/actions.js'

const response = await fetch('/record')
if (!response.ok) throw Error('Cannot load the record')
const edits = createActions({
  initial: await response.json(),
  action: '/edit',
  headers: { 'X-Custom-Key': 'demo' }, // Loopback test fixture only
  optimistic: (state, fields) => ({ ...state, value: fields.get('value') })
})
edits.enhance(document.querySelector('form'))
edits.subscribe(({ state, pending, error }) => {
  document.querySelector('output').textContent = state.value
  document.querySelector('[role=alert]').textContent = error ?? (pending ? 'Saving…' : '')
})
```

Inside a Plasma component pass its `signal` to `createActions`. On unmount the store detaches forms, aborts pending network work and settles outstanding promises. Outside a component call `edits.dispose()` when finished. Both `subscribe` and `enhance` return individual cleanup functions.

For an authorised event stream, pass parsed complete records to `edits.apply(record)`. It returns `true` when the revision advances. Duplicate, older and malformed records leave the store unchanged. When a feed reports a gap, fetch the record again. Read `edits.snapshot` for a copy of the current view. The `revision` always names the confirmed state and `pending` counts outstanding submissions.

## Pending changes

`edits.submit({ value: 'New selection' })` accepts text fields, including repeated fields via `URLSearchParams`. An explicit `revision` pins the user's draft. Otherwise each request uses the latest confirmed revision when it leaves the queue. To coalesce rapid edits call `edits.submit(fields, { key: 'selection' })`. A new edit replaces just the unsent edit with that key. Submit final values rather than increments when coalescing.

The optional `optimistic(state, fields)` callback receives copies and returns a new view. Keep it pure and inexpensive. Plasma replays pending edits when the server state changes. Once an incoming revision passes the in-flight edit's precondition, that prediction drops out to avoid applying an increment twice. No submitted writes run in parallel in a single store.

Each submission resolves with `{ ok, status, error }`. A successful write includes its committed `revision`. A request with no confirmed HTTP result has status `0`. Check `aborted` and `superseded` to distinguish cancelled work. On a failure the view rolls back to the last confirmed snapshot with remaining edits reapplied. A lost response can still mean the server saved the change. Refresh the record or wait for the event before deciding whether to try again.

The store accepts optional `headers` for a pairing or CSRF token, `timeout` in milliseconds (default 15,000), and `maxPending` (default 32). Requests stay on the same origin and refuse redirects. Forms targeting a different endpoint, another window, a different encoding, or file controls retain native behaviour. Use small JSON records for control state. Send large payloads separately.

## Verification

Build the portable CLI and install the locked development packages as in [CONTRIBUTING.md](CONTRIBUTING.md). Run `blood test -k "action revision" -k "action snapshot"` and `python -B tests/actions_live.py`. The [Remix 3.5.0 reference](framework/parity/blood-actions-live.mjs) compares conditional forms, validation, status, redirects and JSON. The optimistic browser store is a Plasma API. Chromium, Firefox and WebKit exercise it against a generated Blood server using native forms, concurrent tabs, real EventSource messages, delayed writes and connection failures.
