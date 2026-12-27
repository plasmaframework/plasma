# Standalone listboxes

A listbox keeps keyboard focus on the list while the user moves a highlight through its options. The selected value can stay put until the user presses Enter, presses Space or clicks an option.

Serve [the small ES module](runtime/listbox.blood) on pages that need this behaviour. Register `router.add("GET", "/listbox.js", "listbox")`. In the matching handler return `req.listbox_script()` for gzip, HEAD and conditional GET. The [test app](tests/listbox.blood.in) shows the complete server route. The module is independent of [buttons, tabs and accordions](CONTROLS.md).

## Select a destination

Give the list a label and `tabindex="0"` for normal keyboard access. Each option is a direct child with a distinct `data-value`. Keep other interactive controls outside the list. A native `select` is a better fit when the form needs to work before scripting starts.

```html
<style>
  #ports { max-height: 10rem; overflow: auto; scrollbar-width: thin; scrollbar-color: #446498 transparent }
  #ports:focus-visible { outline: 3px solid #2861ac }
  #ports [data-value] { padding: .75rem; line-height: 1.5; color: #10294a }
  #ports [aria-selected=true] { font-weight: bold; border-inline-start: 4px solid #d35b0a }
  #ports [data-highlighted=true] { color: white; background: #153e70 }
  #ports [aria-disabled=true] { color: #64748b }
</style>
<div id="ports" aria-label="Destination" tabindex="0">
  <div data-value="hobart" aria-selected="true">Hobart</div>
  <div data-value="perth" aria-disabled="true">Perth</div>
  <div data-value="melbourne">Melbourne</div>
</div>
<output id="route">Hobart</output>
<script type="module">
  import { listbox } from '/listbox.js'
  const route = document.getElementById('route')
  const control = listbox(document.getElementById('ports'), {
    onSelect(value, option) {
      route.textContent = option.label
    }
  })
  // In a replaceable frame, call control.destroy() before removing this view.
</script>
```

The controller supplies the list and option roles, option IDs, `aria-selected`, `aria-disabled`, `data-highlighted` and the list's `aria-activedescendant`. Keep any option IDs unique. The default tab index is −1. Call `control.update()` after inserting, hiding, reordering, removing, renaming or disabling options. Use `hidden` and `aria-disabled="true"` to exclude an option from user choices. Use up to 1,024 options on a connected list.

## Selection and highlight

For an uncontrolled list, `defaultValue` and `defaultActiveValue` initialise two independent strings or `null`. Otherwise the controller reads `aria-selected` and `data-highlighted` from the markup. Selection invokes `onSelect(next, option)`. Moving the highlight invokes `onHighlight(next, option)`. Mouse movement highlights an enabled option and leaving it clears the highlight.

Pass `value` or `activeValue` to control either field. The callback then receives a request. Accept it with `control.update({ value: next })` or `control.update({ activeValue: next })`. A repeated selection still invokes the callback. `control.selected` and `control.active` describe the current options. `control.options` follows document order. Option records include `id`, `node`, `value`, `label`, `textValue`, `hidden` and `disabled`.

- `navigateNext()`, `navigatePrevious()`, `navigateFirst()` and `navigateLast()` mirror ArrowDown, ArrowUp, Home and End. Down wraps past the last choice. Up with no active choice starts at the end. At the first enabled option, Up leaves it there.
- `select(value)` and `selectActive()` require an enabled, visible option. `highlight(value)` lets application code request any highlight, including a disabled option. Use `null` to clear it. `scrollActiveOptionIntoView()` scrolls a visible active option to the nearest edge.
- Typing searches forward by prefix, wrapping once. `data-label` overrides the visible text for lookup. `data-text-value` replaces the label for searching. For aliases, provide `textValue(node)` returning a string or an array of strings. `matchSearchText(text, fromValue)` returns the next match or `null` and defaults to the current highlight. `highlightSearchMatch(text)` also requests the highlight. The buffer holds up to 256 UTF-16 code units and clears after 750 ms, focus leaving the list, Escape or disposal.
- For a multi-select list, set `multiple: true` at mount or `aria-multiselectable="true"` on the list. Choose an option again to remove it. Use an array of distinct strings for `value` or `defaultValue`. The first callback argument is the next selection array and the second is the toggled option. `control.selected` returns the registered selections. Remount to change modes.

`mount(container)` discovers descendants marked `data-plasma-ui="listbox"` and returns a map of elements to controllers. Repeating it reuses those owners. Calling `listbox` on an existing root replaces its controller. `destroy()` removes listeners and clears pending typing while retaining the rendered markup. The controller does not watch for removed roots or provide a form field.

## Comparison scope

The [browser checks](tests/listbox.py) exercise single-value selection against the installed [reference fixture](framework/parity/blood-listbox.mjs) for `@remix-run/ui@0.16.0`. They cover pointer and keyboard behaviour, public reference methods, controlled updates, unavailable options, typeahead, focus, scrolling and disposal. A separate replay of this example checks taps, a disabled destination and keyboard selection at a 390 × 844 viewport. The DOM bindings and generated IDs differ from component mixins.

Plasma leaves Tab and Shift+Tab to the browser so that users can leave the standalone list. The pinned mixin prevents both keys and requests the first enabled option. When the list has focus, Plasma handles an unmodified Backspace even when the search is empty. With a query, it removes the last UTF-16 code unit. The pinned mixin leaves the default browser action available, which can navigate to the previous page in WebKit. The reference fixture records the decision before preventing that navigation. The checks assert the differences separately. Plasma supplies `aria-activedescendant` directly, skips consumed and composing key events, and bounds the search buffer. Multi-selection, automatic mounting and replacement are Plasma features. The comparison excludes popups, comboboxes, range selection, portals, virtualisation and server rendering.
