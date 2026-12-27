# Menus and popovers

Use `menu` for a list of actions. Use `popover` when the panel contains a form, links or other content with its own keyboard behaviour. The two controls share positioning and dismissal. Only a menu supplies menu roles, typeahead and arrow-key navigation.

Register `router.add("GET", "/menus.js", "menus")` and return `req.menus_script()` in its handler. This serves a standalone ES module with gzip, HEAD and conditional GET support. See the [complete route](tests/menus.blood.in). For a plain response use `plasma.menus_script()`. For an application that bundles its own browser modules, write `plasma.menus_source()` to a JavaScript asset.

## Sort and filter a notebook

Try the two controls with touch or a keyboard. Open **Sort** with ArrowDown, press **l** to highlight **Last edited**, then Enter. Open **Filter** and type part of a title. The input keeps its normal editing keys.

```html
<style>
  #notebook { color: #142e52; font: 1rem/1.5 system-ui; max-width: 32rem; margin: 2rem auto }
  #notebook :is(input, button) {
    font: inherit; min-height: 48px; padding: .5rem .9rem; border-radius: .5rem;
    box-sizing: border-box; border: 1px solid #95abc5; color: inherit; background: white
  }
  #notebook button { cursor: pointer }
  #notebook button[aria-expanded=true], #notebook button[data-highlighted] {
    color: white; background: #173f73; border-color: #173f73
  }
  #notebook :focus-visible { outline: 3px solid #d86a18; outline-offset: 2px }
  #notebook :disabled { color: #67778c; cursor: default }
  #notebook [data-popover] {
    width: min(16rem, 100vw - 32px); border: 1px solid #cbd7e8; border-radius: .75rem;
    box-sizing: border-box; padding: .75rem; background: white; box-shadow: 0 8px 25px #132d501f;
    scrollbar-width: thin; scrollbar-color: #58718d transparent
  }
  #notebook [data-popover] :is(input, button) { display: block; width: 100%; margin-block: .35rem }
  #notebook [role=menu] button { text-align: left; border-color: transparent }
  #notebook hr { border: 0; border-top: 1px solid #d7e3f1 }
</style>
<section id="notebook">
  <h2>Notebook</h2>
  <button type="button" id="sort">Sort</button>
  <div id="orders" hidden>
    <button data-name="title">Title</button>
    <button data-name="edited">Last edited</button>
    <hr>
    <button disabled>Author</button>
  </div>
  <button type="button" id="filter">Filter</button>
  <form id="filters" hidden>
    <label>Title contains <input id="query" type="search"></label>
    <button>Apply</button>
  </form>
  <ol id="pages">
    <li data-edited="1">Field notes</li>
    <li data-edited="3">Release plan</li>
    <li data-edited="2">Workshop notes</li>
  </ol>
</section>
<script type="module">
  import { menu, popover, onMenuSelect } from '/menus.js'
  const get = id => document.getElementById(id)
  const pages = get('pages')
  const order = menu(get('orders'), { anchor: get('sort'), offset: 6 })
  const stop = onMenuSelect(get('orders'), event => {
    const byTitle = event.item.name === 'title'
    const rows = [...pages.children].sort((a, b) => byTitle
      ? a.textContent.localeCompare(b.textContent)
      : Number(b.dataset.edited) - Number(a.dataset.edited))
    pages.append(...rows)
  })
  const filter = popover(get('filters'), {
    anchor: get('filter'), initialFocus: get('query'), placement: 'bottom-start', offset: 6
  })
  get('filters').onsubmit = event => {
    event.preventDefault()
    const query = get('query').value.trim().toLowerCase()
    for (const page of pages.children) page.hidden = !page.textContent.toLowerCase().includes(query)
    filter.close()
  }
  // In a replaceable view call stop(), order.dispose() and filter.dispose() on teardown.
</script>
```

## Menu actions

A menu discovers buttons, links with `href`, elements with `data-name` and existing menu items. Use `<hr>` for a separator and `role="group"` with a label to group commands. Mark unavailable items `disabled`, `aria-disabled="true"` or `hidden`. Give each authored ID a unique value with no spaces. The controller generates missing IDs, connects the trigger with `aria-controls` and `aria-expanded`, and names the menu from its trigger unless you supply `label` or an accessible name in the markup. If the floating box wraps a separate list, pass its element as `list`.

- Clicking the trigger or pressing Enter or Space focuses the list. ArrowDown and ArrowUp open at the first and last enabled items. Inside the menu these arrows stop at the ends. Home and End jump to an edge. Press Enter or Space to click an action. Tab and Shift+Tab close the menu and move on.
- Typing searches by prefix, wraps and resets after 750 ms or on leaving the list. Backspace edits the search. Set `data-label` to replace the text label, `data-search-value` for a search term or `searchValue(node)` for a string or array of aliases. The buffer holds up to 256 UTF-16 code units.
- `onMenuSelect(list, (event, signal) => …)` listens for a bubbling `rmx:menu-select` event and returns a stop function. The next invocation or stopping aborts the previous signal. An optional third argument accepts event listener options such as `{ signal }`. `event.item` contains `id`, `name`, `label`, `value`, `type` and `checked`. Use `data-name` and `data-value` for action data. The event is non-cancellable. Preventing a button's click skips the menu selection.
- Use `data-type="checkbox"` or `data-type="radio"` and `aria-checked` for checked actions. A checkbox requests the opposite state and a radio requests `true`. The item shows this state during the 60 ms selection flash. Store the accepted value in application state and render `aria-checked` from that state on close. The app manages radio groups.
- For a nested menu call `menu(child, { anchor: exportButton, parent: order, portal: true })` with a button in the parent list. ArrowRight enters a submenu. ArrowLeft returns to the parent item. Hover opens after 300 ms. Escape or selection closes the tree. For a context menu, pass `context: true` on the root and use right-click, Shift+F10 or the context-menu key.

## Controlling a popup

Both functions take a connected panel and an options object with `anchor`. Use one controller per panel and trigger. The default trigger is a button outside the panel. Set `manual: true` to wire your own trigger, then call `open()`. A manual anchor may also be a viewport rectangle with `x` and `y` plus optional `width` and `height`. Give a menu with a virtual anchor its own accessible label.

- `open()` shows the surface synchronously. Manual menus start at the first item. Override with `open({ strategy: 'first' })`, `'last'`, `'list'` or `'none'`. Pass `at` to override the anchor for one opening. Use `initialFocus` on a form popover and `finalFocus` for a return target. Either accepts a node or a function returning one. The default return target is the trigger. A form leaves focus alone when the user has moved outside it.
- `close()` returns focus by default. Use `close({ restoreFocus: false })` for a single dismissal or `restoreFocusOnHide: false` at mount. `onHide(request)` receives an Escape or outside-click request and can veto it by returning `false`. `onOpen()` runs after showing and `onClose({ reason })` after hiding. Style the panel using `data-state="open"` or `"closed"`. `data-open` stays set until finite exit animations finish or are cancelled. Reopening supersedes a pending hide.
- Set `open: true` for an initially visible panel. `update({ open: false })` closes it. Call `update()` after inserting, disabling, removing or reordering menu items. A menu supports up to 1,024 actions. `isOpen`, `surface` and `activeItem` expose current state. `dispose()` releases listeners, timers and locks, restores owned attributes and puts portalled content back. Remount to change the trigger, list, portal, parent, manual mode or context mode.
- Scrolling is locked by default. A menu allows outside clicks to propagate and a generic popover stops them. For an editor's non-modal toolbar set `lockScroll: false`, `closeOnFocusOut: true` and `stopOutsideClickPropagation: false`. Use `ignoreOutsideClick(node)` for related targets. Live regions and interactive toasts are excluded from outside-click handling. Escape ignores repeated, composing and already consumed key events.
- The default placement is `bottom-start` for menus, `right-start` for submenus and `bottom` for other panels. Choose `top`, `bottom`, `left` or `right` with optional `-start` or `-end`. Numeric `offset` moves away from the edge, `offsetX` and `offsetY` shift along the page axes. Set `inset: true` to align inside the edge or `preferStablePlacement: true` to keep a flipped side while it fits. `data-anchor-placement` records the chosen side. Scroll and resize reposition an open panel. Call `update()` after a layout shift, or set `position: false` to position it yourself.
- `portal: true` moves the surface to the body. Pass a connected container instead for another destination, such as an element inside an open native dialog. Declare the panel at its logical position in the tab order. Keep both ends in the same document's light DOM.

## Comparison scope

The [browser checks](tests/menus.py) run the [fixture](framework/parity/blood-menus.mjs) in separate documents against the locked `@remix-run/ui@0.16.0` menu and popover modules and a generated Plasma server. They exercise 321 states per browser. In 13 initial closed states the reference has yet to connect the inline list to its trigger and Plasma supplies the label immediately. In three states after a submenu selection, the reference revisits the submenu trigger last while Plasma preserves document order. The tests assert both behaviours. Backspace prevents browser history navigation in Plasma. The keyboard test uses a single history entry on the reference page.

The checks also cover failed mounts, cleanup, a manual editor dialog and touch on the example above. The controller API uses authored DOM and native clicks. The comparison excludes component rendering and hydration, shadow DOM and cross-document portals, modal focus trapping, diagonal pointer tracking between menus and the full set of reference anchor options.
