# Inline dialogs

Serve [the dialog module](runtime/dialogs.blood) on pages that open a panel. It has no imports. A page can use [the other controls](CONTROLS.md) independently.

Add `router.add("GET", "/dialogs.js", "dialogs")` and return `req.dialogs_script()` in that handler. The [test application](tests/dialogs.blood.in) registers the route. The request-aware handler supports HEAD, gzip and conditional GET.

## Keep keyboard focus inside a confirmation

Start with a connected, labelled section and a unique ID. Point each opener at the section with `aria-controls` and `aria-haspopup="dialog"`. Use the same ID followed by `-backdrop` for an optional backdrop. Keep both elements hidden until the script opens them. Supply the panel layout and colours in your own stylesheet.

```html
<button type="button" aria-controls="preview" aria-haspopup="dialog">
  Preview draft
</button>
<div id="preview-backdrop" hidden></div>
<section id="preview" aria-labelledby="question" aria-describedby="details" hidden>
  <h2 id="question">Preview this draft?</h2>
  <p id="details">A preview shows the last saved version.</p>
  <button id="keep" type="button" data-close>Keep editing</button>
  <a href="/draft/preview">View saved draft</a>
</section>
<script type="module">
  import { dialog, onDialogChange } from '/dialogs.js'
  const panel = document.getElementById('preview')
  const stop = onDialogChange(panel, event => {
    if (event.reason === 'outside-click') event.preventDefault()
  })
  const confirmation = dialog(panel, {
    initialFocus: () => document.getElementById('keep')
  })
  // In a replaceable frame, run both when the view is removed.
  function dispose() {
    stop()
    confirmation.destroy()
  }
</script>
```

Give the panel a `role` of `dialog` or `alertdialog`. The default role is `dialog`. The controller supplies fixed positioning and a layer order for both the panel and its backdrop. During an exit animation `data-state` is `closed` while `data-open` remains present. To style the backdrop, for example, use `#preview-backdrop[data-open] { background: rgb(13 32 55 / 55%) }`. Preserve `[hidden]` when applying layout styles.

## Own the open state

`dialog(panel, options)` returns a controller with `open`, `show(opener?)`, `close()`, `update(changes)` and `destroy()`. You can also receive it through `options.ref`. A second mount on the same panel disposes the old controller. Openers are discovered at mount. Close buttons use `data-close`. Both default to `type="button"`. An explicit type is preserved.

An open panel that leaves the document releases its scroll lock and background restrictions. A stale controller cannot reopen a detached panel. Dispose the controller and unsubscribe when removing a view, including one that is already closed.

- `defaultOpen` chooses the initial state. Pass `open` to control subsequent changes yourself. For a controlled dialog, apply an accepted request with `controller.update({ open })`. Check `event.defaultPrevented` before accepting it.
- `onDialogChange(panel, listener)` subscribes to the bubbling, cancellable `rmx:dialog-change` event and returns a function that unsubscribes. The listener receives a `DialogChangeEvent` and an abort signal. A subsequent event or unsubscription aborts the previous invocation.
- `event.open` is the requested state. `event.reason` can be `trigger`, `close`, `escape-key`, `outside-click`, `focus-out` or `programmatic`. Browser interactions also supply `event.sourceEvent`. After dispatch, `onOpenChange(open, event)` can inspect or veto the request. `onOpenChangeComplete(open)` follows the transition and finite animations.
- `modal` defaults to `true`. This traps focus, locks document scrolling and makes background content inert. Live announcements remain available. `'trap-focus'` keeps keyboard containment and allows background scrolling. `false` allows focus to leave. Moving to another control outside a non-modal panel can close it without taking focus back.
- Set `closeOnEscape` or `closeOnOutsideClick` to `false` to disable that dismissal. The outside-click option also controls non-modal focus loss.
- `initialFocus` and `finalFocus` accept an element, a function returning one, or `false` to skip focus placement. By default the first available control receives focus, with the panel as fallback. A touch opening focuses the panel. Closing normally returns focus to the opener or previously focused element.

## Scope and checks

This adapter enhances ordinary light DOM panels in place. Use a section or article. The controller rejects a missing or duplicate ID, a detached panel and a native dialog element. A native `<dialog>` has its own top-layer, cancellation and focus behaviour. The comparison covers individual inline panels. Portals, nested dialog ownership, shadow-root navigation, component mixins, framework hydration and a shared popover stack remain outside this comparison.

With the CLI rebuilt and the locked comparison packages installed, run `python -B tests/dialogs.py`. The driver creates a temporary app and compares the served module with `@remix-run/ui/dialog` 0.16.0 in Chromium, Firefox and WebKit. Use `--engine chromium` for a focused pass. Use `--baseline` to compare a native dialog and the existing button controller before adding the dialog adapter.
