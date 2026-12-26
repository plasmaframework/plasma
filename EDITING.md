# Saving an editable document

A document editor needs to know which version the writer saw. The [example server](tests/draft_store.blood.in) ties a typed POST to a conditional SQLite write. The [browser test](tests/draft_store.py) edits the same note from two windows, reloads a dirty tab and restarts the process with its original data.

## The round trip

1. Start with `plasma new notes --sqlite`. Run `db.install_revisions()` at startup. This creates or verifies the tables on a connection you own. See [revision storage](REVISIONS.md) for retention and read options.
2. Read the current revision and decode its body. Return `plasma.action_snapshot(revision, state)`. A revision of zero describes an unsaved document.
3. Register a same-origin GET handler for `req.drafts_script()`. Initialise `createDraft` with that snapshot. Give each open document its own controller.
4. In a POST handler, authorise the write and call `req.json_action<Note>()`. [JSON actions](JSON-ACTIONS.md) check the envelope, headers and byte limit. The default request limit is 8 KiB. A larger document needs a matching `router.max_body` and an explicit limit on the action. Size the entire request, including any escaping.
5. Call `db.save_document("notes", id, revision, std.json.encode(state))`. Send the saved snapshot on success, the current snapshot with HTTP 409 on conflict or a missing-resource response for an unknown document at a non-zero revision. Keep application indexes in the same transaction.
6. After the commit, [publish a change](EVENTS.md) containing a small identifier. Other clients can fetch and pass the result to `draft.receive(snapshot)`. Reconcile from the database on stream open, reset or a missed event. Concurrent notifications can arrive out of order.

```js
import {createDraft, createDraftJournal} from '/drafts.js'

const response = await fetch('/note')
if (!response.ok) throw Error('Cannot open this note')
const journal = createDraftJournal({namespace: 'notes', onError: reportLocalError})
const draft = createDraft({
  url: '/note',
  snapshot: await response.json(),
  onChange(view) {
    if (view.dirty) journal.remember('today', view.baseRevision, view.state)
    else journal.forget('today')
    renderStatus(view)
  },
})
```

Define `renderStatus` and `reportLocalError` in the application. Call `draft.edit({title, body})` when either field changes. Keep dirty text visible when offline or conflicted. Await `draft.flush()` before leaving the page. A false result needs attention. See [drafts](DRAFTS.md) for retry, conflict resolution and disposal.

## Recover changes after a reload

The optional journal uses the current origin’s local storage. Supply a distinct namespace for each workspace and signed-in user. The journal does not encrypt data. Keep confidential material and credentials out of it. Reconsider enabling local recovery on shared devices.

- `journal.remember(id, revision, state)` writes a detached JSON copy. Each editor instance gets a random writer ID. A second tab writing the same document has its own entry.
- `journal.forget(id)` removes only this instance’s copy. Call it after a confirmed save or an explicit decision to discard the edit. Both methods return false on a storage failure. The optional `onError` callback can tell the writer why recovery is unavailable.
- `journal.entries()` returns copies in descending time order. Ignore entries that already match the server. An entry can belong to a tab that is still active. Offer recovery as a separate copy or a reviewed replacement. Keep the local edit’s `baseRevision`. In a conflict, `view.revision` already refers to the newer server copy.
- `journal.discard(entry)` checks the entry’s token against the stored value before removing it. A prompt referring to an obsolete write returns false. Local storage offers no transactional lock between tabs. Server-side revision checks remain necessary.

The journal is optional and synchronous. Check storage availability and the size of the documents in your app. Use `draft.dispose()` when finished. It cancels pending work and does not save outstanding changes.

## Reproduce

With the verification environment in [the contributor guide](CONTRIBUTING.md), run these checks from the framework source root.

```sh
blood run plasmac.main -- bundle
python3 -B tests/json_actions.py
python3 -B tests/drafts.py
python3 -B tests/draft_store.py
```

The typed JSON fixture compares selected requests with the pinned Remix 3.5.0 implementation. The journal, version store and conflict controls are Plasma APIs. The tests exercise their behaviour independently.
