# Autosave a document

Use `createDraft` for a complete JSON document, such as the contents of a page. The editor can keep accepting changes while a save is in flight. The next write uses the revision returned by the server. If someone else writes a different version first, the browser keeps both copies and asks the application to resolve the conflict.

Use [optimistic actions](ACTIONS.md) for distinct form operations that must run in order. Drafts deliberately combine intermediate keystrokes. The helper neither merges text nor implements shared cursors.

## Server contract

1. Serve `req.drafts_script()` from a GET route such as `/drafts.js`. This browser module can use gzip and revalidation. `plasma.drafts_script()` returns the plain module.
2. Check access on every read and write. Return `plasma.action_snapshot(revision, state)` for a read. Each record needs an increasing revision from 0 to 9,007,199,254,740,991. A revision must always identify the same content, including after a restart.
3. Accept a same-origin POST with `Content-Type: application/json` and body `{"revision":4,"state":"New text"}`. Use [`req.json_action<T>()`](JSON-ACTIONS.md) and validate the application fields. The initial router and JSON reader limits are 8 KiB. To accept larger documents, set both `routes.max_body` and the byte limit passed to `json_action`. The limit includes the envelope and JSON escaping.
4. Compare the submitted revision to the current revision and write the document in one transaction. On success, return status 200 with a strictly newer snapshot. On a mismatch, leave storage alone and return the current snapshot with status 409. Keep all editable data in `state`. Additional response fields outside `state` are ignored. A rejection such as 422 can include a JSON `error` string.
5. For live updates, publish the committed snapshot after the transaction. Send snapshots from the same record to `draft.receive(snapshot)`. Refresh the record after reconnecting or missing an event. See [event streams](EVENTS.md).

The [working server](tests/drafts.blood.in) uses an in-memory note for tests. A real app can use [SQLite revisions](REVISIONS.md) for durable history.

## Connect an editor

This example expects a string-valued `/note` endpoint, a textarea, an output element and three buttons with the IDs shown below. Set `data-status` or update the surrounding controls when the view changes. Replacing the text on every keystroke can disturb the caret.

```js
import {createDraft} from '/drafts.js'

const field = document.querySelector('textarea')
const status = document.querySelector('output')
const retry = document.getElementById('retry')
const keep = document.getElementById('keep-mine')
const useServer = document.getElementById('use-server')
const response = await fetch('/note', {cache: 'no-store', redirect: 'error'})
if (!response.ok) throw Error('Cannot open this note.')
const snapshot = await response.json()

function display(view) {
  if (field.value !== view.state) field.value = view.state
  status.textContent = view.error ?? view.status
  retry.hidden = view.status !== 'error'
  keep.hidden = useServer.hidden = view.status !== 'conflict'
}

const draft = createDraft({
  url: '/note', snapshot, onChange: display,
  headers: {'X-Editor': 'test'}, maxBytes: 1048576
})
display(draft.view)
field.addEventListener('input', () => draft.edit(field.value))
retry.onclick = () => draft.retry()
keep.onclick = () => draft.keepMine()
useServer.onclick = () => draft.acceptServer()
```

The test server checks the example header to verify that custom headers reach the handler. It does not authenticate a user.

## Protect unsaved edits

`draft.view` returns a copy. The `onChange` callback receives a fresh copy after each change. The initial state is available immediately through the getter.

| Field | Meaning |
| --- | --- |
| `state` | Current local document, including unsaved typing. |
| `confirmed`, `revision` | Latest known server content and its revision. |
| `baseRevision` | The revision on which local edits are based. During a conflict it can be older than `revision`. Retain it with any recovery copy. |
| `dirty` | Whether local edits still need confirmation. |
| `status` | `saved`, `pending`, `saving`, `error`, `conflict` or `disposed`. |
| `error` | A displayable message or `null`. Use text rendering for server messages. |

- `edit(state)` returns true when the local value changed. Supply plain JSON values with at most 64 nested containers. Cycles, non-finite numbers and unsupported values raise a `TypeError`. The default `delay` is 600 ms after the last edit. Each document has at most one POST in flight and one current local value.
- `await draft.flush()` sends pending work immediately. A second call joins the active batch. It resolves to true when all submitted and buffered edits are confirmed. Failure, disposal and unresolved conflicts return false. `retry()` requests another flush. A failed request does not start a retry loop.
- `receive(snapshot)` accepts only newer snapshots. A clean editor follows the server. A dirty editor retains local changes. A server push can acknowledge a write before the HTTP response arrives.
- On a conflict, compare `state` with `confirmed`. After an explicit choice, `acceptServer()` discards local edits. `await draft.keepMine()` tries the local document against the latest confirmed revision. Another edit can still win that write. A matching 409 can confirm a lost save without writing again. The helper also recognises the exact next revision containing the interrupted save when more typing was already queued.
- The default `timeout` is 15,000 ms per POST. `maxBytes` defaults to 1 MiB for the outgoing JSON and `maxResponseBytes` to 2 MiB for the decoded response. Oversized changes stay dirty. A timeout or abort cannot undo a server commit. A malformed response cannot mark a change saved.
- Before switching records, flush or preserve a recovery copy of the dirty view. `dispose()` clears the timer, aborts the current request and stops notifications. An optional `signal` does the same on abort. Disposal does not wait for a save or provide persistent storage.

## Restore a local draft

The same module exports `createDraftJournal`. Keep the unsent state and its `baseRevision` together, record each tab separately and clear the local copy once the server confirms it. See [the reload example and privacy considerations](EDITING.md#recover-changes-after-a-reload).

## Check the generated app

Rebuild the CLI after changing the module or its test fixture. With the development browsers installed, run the following commands from the Blood checkout.

```sh
blood test -k 'drafts ES'
blood run plasmac.main -- bundle
python3 tests/drafts.py
```

The checks run the shipped module with controlled responses, then exercise two editors against a local Blood app in Chromium, Firefox and WebKit. They cover conflicts, edits in flight, a dropped reply after commit, redirects, large Unicode notes and disposal. These are Plasma behaviours.
