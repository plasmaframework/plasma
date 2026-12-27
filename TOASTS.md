# Toasts and tooltips

Show a short result after an action, offer a way to undo it and describe the action before someone chooses it. The [optional ES module](runtime/notices.blood) works with ordinary HTML.

Register `router.add("GET", "/notices.js", "notices")` and return `req.notices_script()` in the matching handler. The [test app](tests/notices.blood.in) shows the full route. The request helper handles compression, HEAD and conditional requests. For an unconditional response use `plasma.notices_script()`. For a static asset write the UTF-8 bytes of `plasma.notices_source()`.

## Archive a note

The Undo button stays available until someone acts or dismisses the message. A single stable ID means the next archive replaces the previous one. The tooltip gives supplementary information, so the button still makes sense on a touchscreen.

```html
<style>
  button { min-width: 46px; min-height: 46px; border: 0; border-radius: .5rem; padding-inline: .8rem;
    background: #143b69; color: white; font: inherit }
  :focus-visible { outline: 3px solid #e87819; outline-offset: 2px }
  #hint { padding: .6rem; max-width: calc(100vw - 4rem); border-radius: .4rem;
    color: white; background: #122641 }
  #updates { margin-top: 1rem }
  #updates [data-toast] { display: flex; align-items: center; gap: .5rem; padding: .6rem;
    background: #edf4fc; color: #122641; border-radius: .75rem }
  #updates [data-toast-title] { flex: 1; overflow-wrap: anywhere }
  #updates [data-limited] { display: none }
</style>
<p id="note">Trip notes</p>
<button id="archive" type="button">Archive</button>
<div id="hint" hidden>You can restore this note later.</div>
<section id="updates" aria-label="Recent changes"></section>
<script type="module">
  import { toastRegion, tooltip } from '/notices.js'

  const note = document.getElementById('note')
  const archive = document.getElementById('archive')
  const hint = tooltip(archive, document.getElementById('hint'), { side: 'bottom', offset: 8 })
  const region = toastRegion(document.getElementById('updates'), {
    inlineAnnouncements: true,
    render(item) {
      const row = document.createElement('div')
      const title = document.createElement('span')
      title.dataset.toastTitle = ''
      title.textContent = item.title
      const undo = document.createElement('button')
      undo.type = 'button'
      undo.textContent = 'Undo'
      undo.onclick = () => {
        note.textContent = 'Trip notes'
        region.manager.close(item.id)
      }
      const dismiss = document.createElement('button')
      dismiss.dataset.toastClose = ''
      dismiss.textContent = 'Dismiss'
      row.append(title, undo, dismiss)
      return row
    }
  })
  archive.onclick = () => {
    note.textContent = 'Archived'
    region.manager.add({ id: 'archive', title: 'Note archived' })
  }
</script>
```

## Publish and dismiss

For the built-in presentation, omit `render`. Each row shows the title, description and a Dismiss button. Pass strings for text. The default renderer and announcements insert text directly, even if it looks like HTML.

- `createToastManager()` creates a store that can outlive a region. Pass it as `manager` to one or more regions. Omitting it creates a private store at `region.manager`. A store created outside the browser retains no rows.
- `manager.add({ title, description, announcement, id, timeout, data })` returns the ID. Omit `id` to generate one. Reusing an ID replaces the whole record, increments its revision and preserves its place. Omitted fields clear. `manager.items` is a frozen newest-first snapshot. Its entries are frozen, but application-owned `data` is passed through by reference. Listen for `change` on the manager to read a new snapshot.
- `manager.close(id)` removes a row. `manager.closeAll()` empties the store. An unknown ID does nothing. A finite non-negative `timeout` in milliseconds starts when the region displays the publication. Zero schedules the next timer turn. Omit it for a persistent message. Each mounted region owns its clock, so the first one to expire a shared item closes it in every region.
- Hover, keyboard focus, an active touch, window blur and a hidden document pause the region's clocks. A primary touch outside clears the touch hold. The remaining duration resumes once all holds end. With `countdown: true`, supporting browsers animate the inherited CSS property `--toast-countdown` from 1 to 0.
- Give each region its own connected element and a non-empty `label` or `aria-label`. A positive integer `limit` leaves older entries mounted with `inert`, `aria-hidden` and `data-limited`. Style those rows explicitly. `region.update({ label, limit, countdown, inlineAnnouncements })` changes the presentation. Use `limit: undefined` to remove the limit.
- A custom `render(item, previous)` returns a detached element from the same document or updates and returns its previous element. Reuse the previous element to preserve focus inside a revised row. Mark the accessible title, description and dismiss button as in the example, using `data-toast-description` on the description. A prevented click on the dismiss button keeps the item. Other actions are yours to wire.

F6 enters a non-empty region. Tab moves to the newest available toast. Escape dismisses the focused toast. Focus moves to a neighbour when possible. F6 again, Shift+Tab at the start or Tab at the end returns to the previous control.

The default presentation announces the title and description or an explicit `announcement` in a visually hidden polite live region. It hides the visible rows from assistive technology until focus enters the region, then clears the separate announcements. For actions that need to be discoverable by touch or browse mode, use Plasma's `inlineAnnouncements: true`. Available rows remain exposed. The root itself is polite when focus is outside and switches to `off` while focus is inside. This reads the actual row, including action labels, without a separate announcement or an override.

## Explain a control

Use `tooltip(trigger, popup, options)` with two separate connected elements in the same document or shadow root. Give the popup its text and start it hidden. Avoid a second native `title` tooltip. The controller adds `role="tooltip"`, links the popup to the trigger alongside existing `aria-describedby` tokens and keeps the popup out of the normal Tab order.

Keyboard focus shows the hint immediately. Hover waits `delay` milliseconds, by default 600. Leaving cancels a pending open. Moving towards the popup briefly keeps it available to hover. `closeDelay` defaults to zero. A touch alone never opens the hint. Escape, a trigger press or a press outside closes it. Escape and mouse presses suppress immediate reopening until leave or blur. Reserve the popup for explanatory content, with interactive actions in a menu or dialog.

- Set `side` to `top`, `bottom`, `left` or `right`, optionally with `-start` or `-end`. The default is `top`. Set the pixel gap with `offset`. The popup uses fixed positioning, can flip near an edge and shifts across the viewport. Supply an optional child element as `arrow`. Its cross-axis position respects `padding`, defaulting to five pixels. Style the arrow using `data-side` and `data-uncentered`.
- Share `const group = tooltipGroup({ delay: 500, closeDelay: 100, timeout: 400 })` across toolbar hints by passing `{ group }`. Switching to another member while one is open or within the timeout opens immediately. `data-instant` marks these transitions.
- Use `defaultOpen` for an initial state. For a controlled tooltip pass `open`, handle `onOpenChange(next, reason)` and apply the decision with `hint.update({ open: next })`. `hint.open` reads the rendered state. `hint.update({ disabled: true })` closes an open tooltip. A controlled owner can leave `open` true and show it again when re-enabled.
- `onTooltipOpenChange(node, listener, options)` listens for the bubbling `rmx:tooltip-open-change` event. The listener receives a `TooltipOpenChangeEvent` with `open` and `reason`, plus a signal that aborts on the next event or unsubscription. The return value unsubscribes. Reasons are `trigger-focus`, `trigger-hover`, `trigger-press`, `escape-key`, `outside-press`, `group` and `disabled`.

Call `region.dispose()` and `hint.dispose()` before replacing their elements. Both also accept `destroy()` and release their subscriptions when a connected root is removed. Disposing the region leaves the store intact. Dispose a shared group after its members.

## Comparison scope

[The browser checks](tests/notices.py) compare the generated Blood app with [the pinned fixture](framework/parity/blood-notices.mjs) in separate documents. They exercise store updates and invalid inputs, live announcements, countdowns, focus restoration, touch and keyboard events, delayed hover, movement towards the popup, group handoff, controlled changes, placement and dismissal. They also replay the example at a 390 × 844 touch viewport.

Plasma leaves a focused toast in place if Escape is repeating or an input method editor is composing. A held key cannot empty a stack of notifications. The pinned toast mixin consumes both events and dismisses the focused item. The checks assert these two differences separately.

These DOM controllers expose a smaller surface than the component mixins in `@remix-run/ui@0.16.0`. Inline announcements, automatic descriptions, default toast markup and cleanup after DOM removal are Plasma conveniences. Rich component children, hydration, arbitrary anchors, transformed containing blocks and shared portal focus boundaries are outside this comparison. The checks inspect accessible names, roles and live-region markup. They do not verify speech output on a physical device.
