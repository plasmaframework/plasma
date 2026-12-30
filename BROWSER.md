# Browser components

Use the optional ES modules for a client-rendered or adopted DOM subtree. Plasma's native CLI embeds the catalogue and writes the sources into every starter. An application serves the modules it opts into. Its server needs neither a JavaScript interpreter nor an external package installation.

## Serve a module directory

Register the following route alongside the page and serve it with the same router.

```blood
router.add("GET", "/modules/*name", "module")
```

In the handler, match the route and return the script response.

```blood
if req.route == "module" { return req.browser_module(req.param("name") ?? "") }
```

The wildcard preserves dots. The catalogue matches only complete file names, rejects other paths with 404 and never opens the filesystem. Relative imports stay within this directory. The response supports HEAD, gzip and conditional requests. To export static assets, enumerate `plasma.browser_modules()` and write each `plasma.browser_source(name)` under its original name.

For typed package imports and local installation see [the Blood module exporter](MODULES.md).

Use `headers.js` for [live HTTP fields](HEADERS.md#use-live-fields-in-a-browser), `mime.js` for extension lookups and `response-file.js` for conditional Fetch responses. `html-template.js` escapes substitutions, `response-html.js` creates documents and `response-redirect.js` redirects to an application-supplied destination.

For [multipart input](PARTS.md) choose `multipart-parser.js` or `multipart-future.js`. The corresponding form readers are `form-data-parser.js` and `form-data-future.js`.

Use `tar-parser.js` to [read TAR headers and stream entry bodies](TAR.md).

Use `lazy-file.js` to create byte views over browser files and streams. `file-storage-memory.js` holds snapshots. See [lazy files and storage](LAZY-FILES.md).

## Own a DOM root

Serve an HTML page containing `<main></main>` and load the following as a module. The button keeps its state in a closure. The scheduler flushes the initial view and coordinates updates after clicks.

```js
import {createElement as h, createRoot, on} from '/modules/component.js'

function Counter(handle) {
  let count = 0
  return () => h('button', {
    type: 'button',
    mix: on('click', () => { count++; handle.update() })
  }, 'Saved ' + count)
}

const root = createRoot(document.querySelector('main'))
root.render(h(Counter, {}))
root.flush()
```

Call `root.dispose()` when the surrounding page removes this region. Give each tree one owner. Keep the frame helper and independent component roots in separate regions. A component can also own a range bounded by two comments with `createRangeRoot([start, end])`. Pass text as children. Reserve `unsafeHTML` for trusted, sanitised markup.

## JSX and development

`jsx-runtime.js` and `jsx-dev-runtime.js` share element and fragment identity. Resolve the two specifiers emitted by your JSX compiler to these files with an import map or rewrite them during your own build. Plasma serves the compiled browser code. A raw TSX file still needs a compiler.

`component-test.js` exports `render`. Pass a container or let the helper create one, use `$` and `$$` within the root, await `act` after interactions and call `cleanup`. Cleanup also removes an explicitly supplied container.

`refresh.js` exports `setComponentStalenessCheck` and `reconcileRoots`. Reconciliation visits live elements and ranges. Set a predicate for component types that require remounting and clear it with `null` after the update. This hook is separate from [development file watching](HOT.md).

The native browser modules are adapted from Plasma's existing JavaScript implementation. The Blood starter carries its own sources and tests. The [browser checks](tests/browser_modules.py) exercise a generated app and the pinned packages on separate origins. They include both compiler modes, protocol failures, context, scheduler, test helpers, live and disposed roots. See [the register](COMPATIBILITY.md) for the remaining component and server work.

## Validate a browser form

The generated modules include synchronous schemas and native form controls. A schema can describe how to restore values, how to label the form and what validation errors to show.

```js
import {createElement as h} from '/modules/component.js'
import {jsx} from '/modules/jsx-runtime.js'
import {string} from '/modules/data-schema.js'
import {minLength} from '/modules/data-schema-checks.js'
import * as fields from '/modules/data-schema-experimental-form.js'
import * as form from '/modules/ui-form.js'

const schema = fields.object({name: fields.text(string().pipe(minLength(2)))})
export const profile = jsx(form.Context, {
  id: 'profile', schema,
  children: ({fields}) => h('form', {method: 'post', mix: form.root()},
    h('label', {mix: form.label(fields.name)}, 'Name'),
    h('input', {mix: form.control(fields.name)}),
    h('p', {mix: form.error(fields.name)}, fields.name.errors.join(' ')),
    h('button', {type: 'submit'}, 'Save'))
})
```

Pass `profile` to `root.render`. The form uses a regular POST. Keep server validation, request limits, authorisation and CSRF protection in Blood. An input can bypass browser validation. The native form readers remain available with JavaScript disabled.

| File in the module directory | Use |
| --- | --- |
| `data-schema.js` | Build a synchronous schema. `parse` throws a `ValidationError` and `parseSafe` returns success or issues. |
| `data-schema-checks.js` | Compose bounds, UTF-16 length, email and URL checks with `pipe`. A URL check tests syntax only. |
| `data-schema-coerce.js` | Convert strings, numbers, dates, booleans and big integers. |
| `data-schema-lazy.js` | Build recursive schemas on first use. |
| `data-schema-experimental.js` | Inspect checks and shapes without running defaults. |
| `data-schema-form-data.js` | Read single and repeated text or file fields from a `FormData` object. |
| `data-schema-experimental-form.js` | Parse a submission or one field. For failed submissions, omit password and sensitive values, including other fields with the same submitted name. |
| `ui-form.js` | Associate labels, controls, errors, validity, reset behaviour and events with the owning context. |
| `component-server.js` | Serialise a component to a string or web stream in a JavaScript environment. This optional module does not execute on the native Blood server. |

[The comparison](tests/validation_ui.py) includes submitted files, repeated edits, disabled controls, failed submissions and detached roots. Passing an asynchronous validator to a synchronous parser throws `TypeError`. Use synchronous validation for this interface. A promise explicitly returned as a transformed value remains a value.

When porting a synchronous reader, passing `{compatibility:'remix-3.5.0'}` as the third argument to `parse` or `parseSafe` reads the returned object immediately. A promise may appear as a successful result with an undefined value. This does **not** wait for validation. Use the default for input decisions. To consume an asynchronous Standard Schema, await `schema['~standard'].validate(input)` on that external schema and inspect its issues.

For a publicly displayed value with multiple controls, the second argument to `form.object` can be `{compatibility:'remix-3.5.0', publicAliases:['publicAnswer']}`. This names the schema key for a displayable answer in a quiz. The option is copied when constructing the schema. It permits redisplay under that key even if another control masks the same submitted name. Unknown keys, files and protected entries are refused. Leave this option off for passwords, personal details and any other private submission. Keep these settings in application code.

## Compose controls

Use the component modules with a root from `component.js`. The [settings example](framework/parity/controls_example.mjs) is run with the import specifiers mapped to these modules by the [generated browser comparison](tests/control_components.py).

| Module | Usage |
| --- | --- |
| `ui-button.js` | Put `button({disabled, focusableWhenDisabled})` on the element. Prefer a native button. A custom element also receives keyboard activation. |
| `ui-toggle.js` | Use `toggle({defaultChecked: true})` and `onToggleChange(listener)` on the same control. Use `checked` for a controlled value. An input can participate in native form submission. |
| `ui-tabs.js` | Wrap the group in `Context`. Apply `root()` and `list()` to the containers. Pair `tab({name})` with `panel({name})`. Give the list an accessible name. |
| `ui-accordion.js` | Use a `Context` with `type` set to `single` or `multiple`. Wrap each item in `ItemContext` with its own value. Place `trigger()` and `content()` inside `item()`. |

A listener's abort signal ends on re-entry or disposal. Attach cleanup to that signal and move focus before removing a focused control. The component API owns the nodes it renders. Keep separate DOM controllers off those same nodes.

## Build a picker

Start with the [listbox](framework/parity/listbox_example.mjs), [select](framework/parity/select_example.mjs), [combobox](framework/parity/combobox_example.mjs) or [autocomplete](framework/parity/autocomplete_example.mjs) example. Resolve `plasma/component` to `/modules/component.js` and each `plasma-ui/name` to `/modules/ui-name.js`, replacing `name` with the control. The [picker test](tests/picker_components.py) runs those examples against the generated application.

- Use `ui-listbox.js` to manage active and selected options separately. Put the list and its options inside the provider. Supply the value and update it in the selection callback.
- Use `ui-select.js` for a button and a fixed list of choices. Keep a named hidden input inside the form, including when the popup is rendered in a separate container.
- Use `ui-combobox.js` to filter labelled values. The visible input displays the label. The hidden input submits the selected value.
- Use `ui-autocomplete.js` when the text itself is the value. Pass the query signal to any asynchronous lookup and discard obsolete results. Escape restores the text before an inline preview.

These components share display and focus support. For a popup, put the list inside its matching `PopoverContext`. A `Portal` changes the physical container and keeps the same component ancestors. Keep the [direct controllers](CONTROLS.md) and component mixins on independently owned nodes.

## Manage focus in a popup

Use `ui-popover.js` for an anchored panel, `ui-dialog.js` for a labelled dialog, and `ui-menu.js` for a list of commands. Keep the trigger and panel inside one `Context`. An inline panel stays in the current tree. A `Portal` renders the panel elsewhere in the document and keeps its component ownership.

- [Popover](framework/parity/popover_example.mjs) uses `anchor` on the trigger and `surface` inside `SurfaceContext`. Set a destination for focus on show and one for focus on hide. Handle `onHide` so controlled state follows dismissal.
- [Dialog](framework/parity/dialog_example.mjs) places a labelled surface, title, controls and close button inside the matching provider. The default is modal. Select `trap-focus` or `false` explicitly for a different focus policy.
- [Menu](framework/parity/menu_example.mjs) gives each submenu its own context. Use `PopoverContext` for the popup and place command, checkbox and radio items inside the list. Follow the selection event to update application state. Dismissal can continue through the closing transition.

The [surface replay](tests/surface_components.py) covers nested panels, restoration of prior focus, editable elements, reassigned shadow slots, keyboard traversal and invalid trees. The [menu replay](tests/menu_components.py) exercises both inline and portalled submenus under a controlled clock.

## Announce an update or describe a control

Use [a toast manager](framework/parity/toast_example.mjs) for updates that arrive after an interaction. Resolve `plasma/component/jsx-runtime` to `/modules/jsx-runtime.js` in addition to the component and UI mappings above. Give each context one labelled region and map the item IDs to keyed item contexts. F6 moves focus to the region. A focused toast honours a cancelled Escape event. As in the pinned component, a repeated Escape or an Escape during text composition can dismiss it. The separate [direct notification controller](CONTROLS.md) keeps the toast open in those two cases.

Use [a tooltip](framework/parity/tooltip_example.mjs) for supplementary text. Pair each trigger with its popup via `aria-describedby`. A shared `GroupContext` coordinates hover delays across neighbouring controls. Keep the control's accessible name meaningful while the popup is closed. The [notification replay](tests/notice_components.py) exercises both examples, malformed component trees, timer changes, slot ownership, focus and disposal.

## Route a document in the browser

Use `spa.js` for a client-owned document. Install `render(transform)` as router middleware and return `context.render(node, init)` from the route. The optional transform receives the node and the request context. Call `run(router, {fallback})` once and await the returned runtime's `ready()` before interacting with the first view. Dispose the runtime when the document is released. Keep server rendering and client-entry hydration on the regular component path. A SPA route cannot load a client entry.

The [navigation example](framework/parity/spa.mjs) exercises ordinary requests, form submissions, same-origin redirects and invalid responses. Response metadata is local to the document. Cloning a response loses its view. Repeated navigation may abort an earlier route. Pass the request's abort signal through to any pending work.

## Load a module after navigation

Import `detectMultipleImportMapSupport`, `importModule`, `importShim` or `preloadShim` from `import-maps.js`. Use `await importModule(name, base)` to choose between the browser's resolver and a fallback. The default base is the document's current base URI. The fallback loads `module-lexer.js` on demand. It requires support for the first import map and permission for the module URLs in use. A blocked feature check selects the fallback. Use only application-controlled mappings and module origins.

For [client entries introduced during navigation](tests/map_navigation.py), supply `loadModule(url, name)` to `run`. Await `importModule(url)`, select the named export and check that it is a function. In `processClientEntryPreloads(urls)`, return the URLs when `await detectMultipleImportMapSupport()` succeeds. Otherwise start `preloadShim(urls)` and return an empty list so the browser does not also request the links. The comparison loads a component whose dependency first appears on the same visit, preserves an edit on the next page and disposes the replaced entry.

The [module resolver](tests/map_urls.py) looks up the spelling of a specifier before serialising the URL. For example, a space in an import map key differs from the three characters `%20`. A browser can apply its own URL mapping after that lookup. Supply an absolute parent URL with its path, including a trailing `/` for a directory. `import.meta.resolve` in rewritten JavaScript preserves the spelling of relative names. Network requests use the serialised address. A `blob:` parent cannot resolve a relative path. Both loaders report the name with forward slashes and expand `.` and `..` to `./` and `../` in the error.

Use consistent spelling for a module with shared state. For example, `./a b.js` and `./a%20b.js` can reach the same file. When the shim rewrites the module to handle dynamic imports, each spelling gets its own execution, namespace, metadata and cached failure. A normal browser import can share one namespace. Integrity applies to the serialised address across all spellings. A change rechecks every pending import while already linked namespaces remain available.

Overlapping imports of the same rewritten module share its source and evaluation. Each native import still settles independently. The loader keeps temporary blob URLs available until the last overlapping import finishes. The [browser checks](tests/preloads.py) include one caller resolving while a second rejects.

When a script adds an import map, a synchronous `import.meta.resolve` in the same turn still sees the previous mappings. Await `importShim` to use the new entry. The shim reads the inline text when its turn arrives. If you edit a queued script, the shim sees the revised names while the native resolver retains the names it already observed. Add a separate script for consistent results. An edit can add an integrity requirement and cannot remove a requirement the loader has already observed.

The fallback checks newly supplied integrity requirements before reusing earlier data. It rejects unsupported import attributes even when the underlying module is already available. A preload normally reuses a linked module.

Pass either a string or a read-only list of specifiers to `preloadShim`. Empty slots are skipped. An unreadable entry or an unresolved name ends that batch immediately. Earlier requests can still complete. Preloading is a hint, so a failed hint does not reject the caller's promise. Use `importShim` to observe an actual loading error.

The shim starts up to 100 fetches at once across hints and imports. It starts the next queued request as soon as response headers arrive or the fetch fails. A slow body can keep a hint pending while other modules load.

To warm the HTTP cache independently, call `await preloadShim(names, document.baseURI, { compatibility: 'remix-3.5.0' })`. This gives explicit hints a separate registry. The first hint for an already linked URL can fetch the resource once. Concurrent and later hints for the same URL and integrity value share that work. They leave the live namespace alone. Repeated preloads never require a second evaluation.

### Import map differences

The [browser replay](tests/browser_replay.py) checks native registration, fallback resolution, cyclic imports, redirects and invalid mappings. The [preload tests](tests/preloads.py) exercise the compatibility option and include independent tests for real network requests, in-flight imports and policy changes.

| Situation | Locked reference | Plasma |
| --- | --- | --- |
| A digest changes after preload or while dependencies are loading | Can evaluate the earlier source | Checks the pending bytes against the new requirement and fetches again if necessary |
| An observed map is removed or the document base changes | Can lose a previously observed requirement | Retains the requirement on the observed URL |
| The parent is only an origin without a trailing slash | A relative name can replace the host | Resolves against the root of the original host |
| A file URL has a host and the requested path starts with `/` | Can drop the host | Keeps the file host when resolving the path |
| A verified source is ready | May make another request for execution | Executes the checked bytes |
| A dynamic import requests an unknown type or supplies invalid attributes | Can treat the request as ordinary JavaScript | Reports an error and preserves any previously linked namespace |

Both preload modes retain these checks. The public path remains marked **Different** in the [Blood register](COMPATIBILITY.md).

When moving an app, install the initial map before any module scripts. Include the digest for each versioned URL before its first hint or import. Supply a parent with an explicit path, even if the path is just `/`. Omit attributes when loading ordinary JavaScript.

If a server delivers an old file, a preload can appear to succeed. Await `importShim` to confirm the load. Give the corrected file a fresh URL and import name, then add both the mapping and its digest in one script. The [versioned editor test](tests/preloads.py) checks that the original stays usable, the stale version still fails and concurrent imports of the correction share a namespace. Both loaders request each URL once in this example.

To check the differences from the checkout root, run `python -B tests/replay.py remix/multiple-import-maps-polyfill --run` with the [comparison dependencies](CONTRIBUTING.md#compare-with-remix). The [pending graph checks](framework/tests/import_map_races.py) record both network requests and which source actually ran. The [registration checks](framework/tests/import_map_registration.py) include removed maps, moved bases and eleven invalid attribute or option cases. The [URL checks](tests/map_urls.py) compare both kinds of parent URL without requesting a different host.

## Test and refresh a component

`assert.js` supplies the default assertion, named assertions and `expect`. For example, use `expect(result).toEqual(expect.objectContaining({title: "Blue"}))` for part of a returned object. Await promise matchers. A failed comparison throws an `AssertionError` with the actual and expected results.

The `hot-browser.js` and `hot-server.js` modules implement the registration and update operations for transformed JavaScript. Only commit a group of wrappers after evaluation succeeds. The two modules keep separate version tables. Use the browser module together with `refresh.js`. Disposed component handles report cancellation even when first read after removal. Set `compatibility: "remix-3.5.0"` on `createRoot`, `createRangeRoot` or `run` when migrating a component that relies on the pinned lifetime rules. This also reaches nested and hydrated roots. The first read after removal can then return a live signal. A component that fails before mounting has no unmount notification. If an update fails after inserting siblings, previously inserted content may stay visible after a later edit. Prefer the default for new code. The [three-browser replay](tests/hydration_modes.py) checks the alternative setting separately. The [native watcher](HOT.md) has its own protocol. These modules do not transform source files or start a supervisor.

Both client modes synchronise each render into the component's current `handle.props` object. If a component replaces that object, the next local update or parent render copies the incoming values into the replacement and removes stale fields. Keep draft state in a separate variable. A frozen replacement can make the update fail. A later parent render can recover after the component supplies a writable record.

In compatibility mode, `handle.frame` and `handle.props` are the two enumerable fields. The ID, signal, frame collection, context and callbacks are read-only accessors. A hydrated root retains its supplied ID. Other client components receive IDs such as `c1` and `c2` on first read across roots using the same module. The default continues to generate random IDs. The [component tests](tests/browser_modules.py) compare both render modes, disposal and recovery against the pinned browser client.
