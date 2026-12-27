# Render a component and keep it interactive

A reading list can be used as soon as its HTML arrives. Type into a note before the application module loads. Change the order and check the note still belongs to the same book. The [Blood renderer](examples/shelf/main.blood) and [browser entry](examples/shelf/shelf.js) share a typed JSON value and stable book IDs.

## Run the example

From the directory containing this guide, use the CLI built from the same checkout. These commands create a new temporary directory.

```sh
export PATH="$PWD/bin:$PATH"
demo=$(mktemp -d)
(cd "$demo" && plasma new shelf)
mkdir -p "$demo/shelf/public"
cp examples/shelf/main.blood "$demo/shelf/app/main.blood"
cp examples/shelf/shelf.js examples/shelf/shelf.css "$demo/shelf/public/"
(cd "$demo/shelf" && blood pkg fetch && plasma dev)
```

Check a book and type a short note. **Newest first** moves the existing rows. The note, selection and checkbox stay with the book. With JavaScript disabled, the GET form asks the server for the other order and includes the current draft fields in the URL. Use public sample text. A real app with private notes should save with an authorised POST and redirect.

## Render in Blood

Define a `std.Json` record for the public props. Pass a renderer of the form `fn shelf(mut tree: plasma.View, list: List)` to `plasma.render_component("Shelf", "desk", list, shelf)`. The same record feeds the renderer and the component's data attribute. Treat all properties as public. A client entry expects a JSON object.

- `tree.open("article", [])` starts an element. `tree.close()` closes its actual tag.
- `tree.text(content)` escapes text. `tree.element("h1", [], title)` writes one text-only element. `tree.empty("input", [("value", note.clone())])` writes a void element. An HTML flag such as `disabled` is true when present, even when its value is the empty string.
- Supply a stable final key to move a row, for example `tree.open("li", [], book.id)`. The browser uses the same key on the same tag. Keys are unique among siblings. An omitted key uses position.
- For a fragment without an interactive entry, create `plasma.View.new()` and consume it with `tree.finish()`. Both render paths return `Result<str, str>`. Handle the error before starting the response. A broken tree cannot publish a partial fragment.

The [renderer](runtime/views.blood) lists supported HTML elements and attributes. It accepts ordinary form elements, text, lists and tables. It checks names, URL fields, duplicate attributes, repeated sibling keys and the 64-level depth limit. Use root-relative URLs, anchors, query strings or explicit HTTP(S) URLs. Apply your own origin policy to destinations. A view does not accept inline scripts, event attributes, arbitrary styles or raw HTML. Author valid HTML nesting and matching structure on both sides. Browsers repair invalid markup before attachment.

## Attach the client

Return `req.views_script()` for the module and `req.frame_script()` for the [frame runtime](FRAMES.md). Ship a same-origin entry module with your page. The original document selects it through `data-plasma-module` on the frame script. A fetched fragment cannot request a new executable module. Keep the module path relative when mounting under a subdirectory.

In the browser, export `entry(setup)` under the same name as the Blood entry. The setup function runs once per mount and returns a synchronous render function. `element(tag, props, ...children)` accepts nested arrays, text and elements. Booleans, undefined and null children produce no text. Pass handlers as `on: { click: handler }`. Use `defaultValue` or `defaultChecked` for drafts. Set `value` or `checked` when the render owns the value, and reflect edits in application state before requesting an update. A textarea takes its value through a property.

If someone edits an input or textarea before attachment, its handlers receive a bubbling `input` once the whole view is connected. A field that has lost focus also gets `change`. Checkboxes, the newly checked radio button, range, colour and file inputs get both events even while focused. Read the live field in the handler and request an update when you accept a controlled edit.

```js
import {element, entry} from '/views.js'

export const Title = entry(handle => {
  let title = handle.props.title
  function input(event) {
    title = event.currentTarget.value
    handle.update()
  }
  return () => element('input', {name: 'title', value: title, on: {input}})
})
```

A select follows a different rule. Render the initial `selected` attributes on the server. A select with `defaultValue` keeps a browser choice made before attachment. A select with `value` takes the rendered choice when it attaches. Neither replays early events. A change to a text field's `defaultValue` updates its reset value and preserves a live draft. Moving a row with the same key keeps the field, focus and selection. Changing the key creates new fields from the current render and discards local drafts.

The handle supplies `root`, `props`, `state`, `signal`, `frame` and `frames`, alongside a stable mount ID, `update()` and `queueTask(callback)`. The props object keeps its identity across compatible frame visits. Removed properties disappear. Multiple updates in the same turn share a promise. The resolved signal aborts on the next render or unmount. A queued task sees the committed DOM and receives that same short-lived signal. Use the longer setup signal for subscriptions that should survive a render. Calling `update()` during rendering throws. Validation happens before rewriting the live tree.

A structured view owns its ordinary descendants. Put independent frames and interactive component roots alongside it. For an existing section with nested frame or component owners, use [the imperative setup path](FRAMES.md) and `plasma.component`. It accepts trusted markup and updates only the parts you choose. The structured API does not implement arbitrary JSX, component mixins, portals, SVG or a client-side application router.

## Verification

Run `python3 -B tests/views.py` with a fresh CLI, the locked comparison packages and the three Playwright browsers. The [driver](tests/views.py) checks a generated app against the [Remix 3.5.0 fixture](framework/parity/blood-views.mjs) with `@remix-run/component@1.5.0`. It compares documents in both sort orders, edits while the module is held, disabled buttons, submitted fields, item identity, focus, selections and two order changes. A second form compares early and later edits, event order, radio and select choices, changed defaults, reset, moves and replacement with focus starting on either text control. The driver also compares setup, batching, queued tasks, re-entrant update refusal and cancelled signals. No-script form submission, malformed view rejection, controlled inputs, error recovery and listener removal are checked separately in Plasma.

The Shelf comparison reloads the top frame in both sort orders. It checks that a draft keeps its selection, untouched notes take the new defaults and a native form reset restores the latest server value, including an empty string. The driver reports the caret separately when a later refresh shortens a clean note. Plasma keeps the previous position up to the end of the new text. Remix moved it to the start in Chromium and WebKit.
