# Select, combobox and autocomplete

A booking form might ask for a seat, a destination and a meeting place. A **select** offers fixed seats. A **combobox** lets a traveller filter destinations while submitting an airport ID. **Autocomplete** suggests meeting places and accepts a new one.

Serve [the standalone browser module](runtime/choices.blood) on any route. For example, register `router.add("GET", "/choices.js", "choices")` and return `req.choices_script()` from its handler for GET, HEAD, gzip and revalidation. [The generated app fixture](tests/choices.blood.in) shows the complete route. For a plain response use `plasma.choices_script()`. For a versioned static asset write `plasma.choices_source()` to the asset pipeline. All three use the same module.

## Try a booking

Save this page on the same origin. Try the disabled aisle seat, type `To` in Destination and choose Tokyo with the keyboard. Enter any meeting place and press Review.

```html
<!doctype html>
<html lang="en-AU">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trip details</title>
<style>
  * { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: #5276a6 transparent }
  body { font: 1rem/1.5 system-ui; color: #10294a; background: #f3f7fd; margin: 0 }
  form { margin: 2rem auto; padding: 1rem; max-width: 28rem; background: white }
  label, #seat-name { display: block; font-weight: 600; margin: 1rem 0 .25rem }
  button, input { font: inherit; color: inherit; background: white; padding: .6rem .8rem;
    min-height: 46px; border: 1px solid #5276a6; border-radius: .5rem }
  :focus-visible { outline: 3px solid #d95c08; outline-offset: 2px }
  #seat, input { width: 100%; text-align: start }
  #seat::after { content: '▾'; float: right }
  [role=listbox] { z-index: 1; border: 1px solid #5276a6; background: white; border-radius: .5rem }
  [role=option] { padding: .75rem; min-height: 46px; cursor: pointer }
  [aria-selected=true] { font-weight: bold; border-left: 4px solid #d95c08 }
  [aria-disabled=true] { color: #64748b; cursor: default }
  [data-highlighted=true] { color: white; background: #153e70 }
  .line { display: flex; gap: .5rem }
  .line input { min-width: 0 }
  [type=submit] { margin-top: 1.5rem; background: #123e75; color: white }
  output { display: block; margin-top: 1rem; overflow-wrap: anywhere }
</style>
<form id="trip">
  <span id="seat-name">Seat</span>
  <button type="button" id="seat" aria-labelledby="seat-name">Choose a seat</button>
  <div id="seats" aria-label="Seat choices" hidden>
    <div data-value="window">Window</div>
    <div data-value="aisle" aria-disabled="true">Aisle</div>
    <div data-value="middle">Middle</div>
  </div>
  <input type="hidden" name="seat" id="seat-code">

  <label for="port">Destination</label>
  <input id="port">
  <div id="ports" aria-label="Destinations" hidden>
    <div data-value="ADL">Adelaide</div>
    <div data-value="HBA">Hobart</div>
    <div data-value="HND" data-label="Tokyo">Tokyo · Haneda</div>
  </div>
  <input type="hidden" name="airport" id="airport">

  <label for="meet">Meeting place</label>
  <div class="line">
    <input name="place" id="meet">
    <button type="button" id="clear" hidden>Clear</button>
  </div>
  <div id="places" aria-label="Meeting places" hidden>
    <div data-value="Arrival hall">Arrival hall</div>
    <div data-value="Taxi rank">Taxi rank</div>
  </div>

  <button type="submit">Review</button>
  <output id="summary"></output>
</form>
<script type="module">
  import { select, combobox, autocomplete } from '/choices.js'
  const byId = id => document.getElementById(id)
  const seat = select(byId('seat'), byId('seats'), { hiddenInput: byId('seat-code') })
  const port = combobox(byId('port'), byId('ports'), {
    hiddenInput: byId('airport'),
    searchValue: row => row.dataset.value === 'HND' ? ['Tokyo', 'Haneda', '東京'] : undefined
  })
  const places = byId('places')
  const meet = autocomplete(byId('meet'), places, {
    clearButton: byId('clear'), openOnInputClick: true,
    onQueryChange(query) {
      for (const row of places.children) {
        row.hidden = !row.dataset.value.toLowerCase().includes(query.toLowerCase())
      }
      meet.refresh()
    }
  })
  byId('trip').addEventListener('submit', event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    byId('summary').textContent = [data.get('seat'), data.get('airport'), data.get('place')].join(' · ')
  })
  // In a replaceable view, dispose of seat, port and meet before removing it.
</script>
</html>
```

## Give the controls a name

Use a labelled button for `select` and a labelled text or search input for the two editors. Name the list separately with `aria-label`, `aria-labelledby` or the `label` option. Place the trigger and list in the same document tree before mounting. Use `hidden` on the popup in the initial markup. A native form control is useful when users need to interact before JavaScript loads.

Each direct child with a distinct `data-value` becomes an option. The empty string is valid. `data-label` overrides the visible text for the selection. Give a row `hidden` to exclude it or `aria-disabled="true"` to keep it visible and unavailable. Use unique IDs or let the controller assign them. A disabled button row is also unavailable. Keep nested interactive controls outside options.

For a select with an icon, mark the text span `data-choice-label` or pass it as `labelNode`. The controller changes only this text and keeps the button's existing description. `defaultLabel` sets the initial text. With an initial ID, supply a matching label or let the controller use the selected row's label.

For select and combobox, supply a named hidden input to submit the chosen ID. `defaultValue` sets the initial ID. A combobox initially displays that string unless the input already contains text. For autocomplete put the name on the editor itself. Disabling a controller disables its form field.

## Keyboard and pointer

- Select opens on activation or an arrow key and moves focus to the list. Use Home or End to jump, arrows to move, and Enter or Space to choose. Typing a prefix on a closed button selects a match. On the list, it moves the highlight. The search buffer clears on Escape, blur or after 750 ms.
- Combobox keeps focus in the editor. Typing clears the previous ID and filters by case-insensitive prefix. Enter commits the active option. On blur an exact enabled match commits and unmatched text clears. Escape dismisses and clears an unmatched draft. `searchValue(row)` can return a string or array of aliases. Without a callback result, lookup uses `data-search-value`, `data-text-value` or the label.
- Autocomplete leaves filtering to the application. A committed suggestion uses its `data-value`. Choose `openOnInputClick`, `autoHighlight` (`true` for non-empty input or `'always'`), `inlinePreview` for keyboard preview and `loopHighlight: false` for bounded movement. With the default loop, passing the end returns to the typed value before the first option. Enter without an active row can submit. Escape restores the typed value. `clearButton` takes a button element.
- Mouse movement highlights a row. Clicking or tapping chooses it. All controls skip hidden and disabled options. Composing key events never select a row. Tab dismisses the popup and continues focus traversal.

## State, results and removal

Read `value`, `label`, `isOpen` and `activeOptionId`. Call `open()`, `close()`, `clear()` or `select(value)`. Selection by ID requires an open control and an enabled row. `update({disabled, readOnly, value, open})` accepts a partial patch. Use `null` to clear an ID and `''` for empty free text. `refresh()` rereads rows after an edit, insertion, reorder or removal. Call `dispose()` before replacing a view. It removes listeners and observers, releases managed attributes and cancels queries. Remounting on a shared trigger or list releases its previous owner.

- `onSelect(value, row)` observes option activation, including a repeated choice. `onOpenChange(open, reason)`, `onClose(reason)` and `onHighlightChange(value, reason)` report popup and highlight changes.
- The bubbling `plasma:select-change` and `plasma:combobox-change` events carry `value`, `label` and `optionId` on the event. Clearing a combobox selection sends three nulls. The events originate on the trigger.
- Autocomplete calls `onQueryChange(query, signal)` for changed queries and `onValueChange(value, reason)` for edits, clearing and option selection. Its corresponding bubbling events are `plasma:autocomplete-query-change` and `plasma:autocomplete-value-change`. Pass the query signal to `fetch`. Before replacing rows, check `signal.aborted` and ignore stale results. Run `refresh()` after updating the list. Empty results may arrive later. Blur and Escape cancel a pending reopen.
- To control autocomplete externally, pass `value` or `open` at mount and respond to the respective callback with `update({value})` or `update({open})`. An unacknowledged edit can remain in the DOM and appear in form data. Explicitly apply the previous value to reject an edit.

For an app-owned popup wrapper containing the list, pass it as `surface`. For a panel appended elsewhere in the same tree, `portal: true` on select returns Tab to the order beside its button. The application places and removes the panel. `position: false` retains custom positioning. `manual: true` on select preserves the trigger's label and click handler. Call `open()` after inserting the panel.

An embedded search panel can mount `autocomplete(input, list, {inline: true, activate: true})` or use `combobox` for explicit destination IDs. Inline mode leaves the list visible and filtering to the application. Up from no highlight visits the last enabled row. Enter without a highlight takes the first. `activate: true` routes keyboard activation through the row's existing click handler. That handler owns the resulting action. Use `refresh()` when a query changes. For additional results from **the same query**, `refresh({preserveHighlight: true})` links the current value to its new row if still available. A missing, hidden or disabled row loses the highlight. The host dialog owns Escape and dismissal.

## Verification scope

[The browser checks](tests/choices.py) run this page at 390 × 844 with touch and compare a generated app with [isolated fixtures](framework/parity/blood-choices.mjs) for `@remix-run/ui@0.16.0`. They use Chromium, Firefox and WebKit. The checks compare form submissions, focus, roles, text, linked options, visibility, events, query cancellation and selected callback sequences. They separately exercise 2,050 inline options, replacement, composed keys, malformed configuration, cleanup and manual positioning.

Eleven of the 307 paired observations per engine cover five deliberate differences.

- Plasma links the initially highlighted select option immediately. The pinned list waits for navigation to set the active ID.
- Plasma dismisses a select on programmatic focus transfer. The pinned panel can remain open.
- Blurring an exact combobox entry after Escape keeps the hidden field and selection in sync in Plasma. The pinned field and option can stay stale after the change event.
- Plasma clears the closed combobox filter when the user erases the draft. The pinned hidden list can retain its previous filter until reopening.
- An autocomplete disabled during keyboard preview can be re-enabled in Plasma. The pinned input and clear button remain disabled in this sequence.

These are DOM controllers. Component mixins, server-rendered hydration, popup animation timing, nested portal boundaries, rich fallback panels, live announcements, grouped and virtualised rows and multiple selection remain outside this comparison. For a visible list with optional multiple selection see [standalone listboxes](LISTBOX.md).
