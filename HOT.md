# Edit a component without losing your place

With `plasma dev` running, change a component or a helper it imports. Plasma can refresh the component while the same input keeps its focus, selection and value. The current frame, history entry and other components stay on the page.

## Try it in Harbour

Create the [streaming starter](FRAMES.md) using a CLI built from this checkout.

```sh
plasma new harbour --stream
cd harbour
blood pkg fetch
```

Create `public/label.js` with one export.

```js
export const prefix = 'Trip note for '
```

In `app/main.blood` add this registration beside `/board.js` inside `routes()`.

```blood
router.asset("/label.js", "public/label.js", "text/javascript; charset=utf-8", policy)
```

Add `import { prefix } from './label.js'` at the top of `public/board.js`. Change the line that sets the label to `label.textContent = prefix + destination`.

Run `plasma dev` and open the address it prints. Choose a fare, type a note and select a few words. Change `Trip note for ` to `Meeting place in ` in `public/label.js` and save. The label changes while the selection and fare remain in place. Temporarily delete the closing quote in `label.js` and save again. The console reports an error. Restore the quote and save to retry the update.

## How updates reach the page

The original frame script names the trusted component entry points in `data-plasma-module`. Register each JavaScript dependency with `router.asset`. A helper needs no component export. A new asset registration changes the Blood application and causes the usual rebuild.

The development server records the public URLs referenced by each registered module. After an edit the browser follows the imports back to the affected entries. A shared helper can update several components. A cycle or a pair of edits in one poll still schedules each entry once. The server adds the same revision to the affected imports, keeping query strings and fragments intact. Untouched sibling modules normally keep their original URLs. A module updated earlier in the session may run again, so put per-instance side effects in component setup and remove them on `signal.abort`.

A compatible update remounts live instances with a shallow copy of their `state`. Export a different `version` to start with fresh state. Each old signal stays active until every replacement for that entry has mounted. A failed import, incompatible export or thrown setup reports `plasma:error` and keeps the previous listeners. Plasma restores focus and selection on surviving controls. Application writes to the DOM, nested objects and external services cannot be rolled back.

Documents with an explicit script-free content security policy receive no development script. CSS links swap after the replacement loads. A changed template, an unclaimed script or a successful Blood rebuild can reload the document. A pending asset reload waits for failed updates to recover. A failed Blood build leaves the last working server running.

When an ordinary same-origin `<script type="module" src="…">` and a component import the same helper, the ordinary script needs a fresh document to see an edit. Plasma reloads once if any import path from that script to the helper bypasses an accepting component. Imports through the accepting component alone can still update in place. Registering a file without loading it as a script does not create another document entry.

### When a Blood edit fails

With both the CLI and generated runtime from this checkout, an open tab displays **Build failed** while it serves the last working version. Read the diagnostic in the terminal running `plasma dev`. The notice leaves your draft, focus and selection alone. Use **Dismiss** to hide it in that tab. Undo the broken edit and the notice clears on the next check without restarting the server. Saving a different working version rebuilds and reloads as usual.

The supervisor records the failure with an empty file in its private build directory. Only the development state endpoint reports `X-Plasma-Build: failed`, including on a conditional 304. It keeps the previous build ID, asset validators and snapshot body. The client needs no additional requests. A replacement that exits and restores the previous server also sets the marker. A newer save supersedes an older failure before it can set a notice. The first compile still needs to succeed before there is a page to notify. A standalone executable has no development endpoints by default.

## Scope and limits

- The scanner recognises relative and root-relative literal `import` declarations, re-exports, side-effect imports and `import('./file.js')`. A literal dynamic import may have enclosing parentheses, comments or a second options argument. Backticks work when there are no substitutions. Plasma tracks registered `text/javascript` and `application/javascript` assets. The browser resolves modules and checks JavaScript syntax.
- Filename characters written as `\xHH`, `\uHHHH` or `\u{…}` work for ASCII letters, digits, dots, underscores, hyphens and tildes. A revision leaves the spelling intact. Write separators, query strings and fragments literally.
- Use simple local URLs. Computed imports, template substitutions, other escapes, percent-encoded paths, package names, import maps and other origins fall outside the graph. A literal dynamic import may be tracked before its branch runs. Reload manually after changes the scanner cannot see. The scanner is a bounded lexer, so it cannot classify every JavaScript grammar edge.
- Only a trusted application registration supplies a disk path. No module contents or template paths appear in the development state. Keep the `plasma` query parameter available for revisioned development requests. Very long sessions can re-import the whole registered branch when the list of affected module indices exceeds its URL budget.
- The first poll reuses the document’s snapshot validator. While idle the browser waits 600 ms between checks. After detecting a change with a usable validator, a visible page checks again every 150 ms for up to 12 polls. Returning to the tab or switching back from an editor requests a fresh check with the current validator if available. If a check or update is already running, Plasma queues a single follow-up. A hidden page cancels its timer and any outstanding state request. It checks immediately on return. Checks also pause on `pagehide` and resume on a visible page restored from browser history.
- If the server stops, the tab retries after 600 ms, then 1.2, 2.4 and 4.8 seconds, up to a maximum of five seconds between attempts. Switching back to the page requests an immediate check. A valid response restores the usual timing. A failed Blood edit with the previous server still running continues to use the ordinary schedule.
- When file identity and status-change timestamps are available, an unchanged poll with the current weak tag returns an empty `304` without reading asset contents. A wildcard, a list of tags or a failed precondition requires a complete snapshot before the server can return an early response. If a module cannot be read, the response includes its empty digest and omits the validator. After 20 consecutive `304` replies, the next check requests the full contents of the snapshot to catch coarse timestamp changes. Unavailable metadata or a missing file disables the shortcut. The server respects each registered file limit and the framework’s 16 MiB ceiling.
- This is Plasma’s component workflow. Remix has a compiler, a watcher channel and `import.meta.hot` callbacks. Plasma uses native Blood, browser module imports and the existing component lifecycle. It needs no JavaScript tooling in the running server. Ordinary builds omit the development endpoints and serve the original module bytes.

## Verify the behaviour

Follow the [contributor setup](CONTRIBUTING.md) for the pinned development dependencies and Playwright browsers. From the checkout run the focused checks.

```sh
blood test runtime/ -k "hot modules" -k "only development" -k "the dev flag"
blood run plasmac.main -- bundle
python -B tests/hot.py
python -B tests/hot_graph.py
```

The [Remix 3.5.0 comparison](framework/parity/blood-hot-graph.mjs) uses the pinned asset server’s watcher channel to check direct and transitive update targets, a syntax error and repair, and a script without an accepting owner. It checks a shared helper with and without a separate import path from an ordinary script. TypeScript 6.0.3 emits eight more helpers for this test. Six literal imports keep the accepting component, including three with escaped filenames. A concatenation and an interpolated template leave the edited module with no known owner and trigger a document reload. [The browser check](tests/hot_graph.py) generates a fresh Harbour project and exercises those decisions in Chromium, Firefox and WebKit. It also checks renamed files, restored modification times, a cycle, a lazy import, paired saves, two owners, failed setup, listener disposal and a delayed full reload.

The [scheduling check](tests/hot_schedule.py) advances the poll timers in Chromium, Firefox and WebKit. Across 60 seconds of scheduled delays, a visible idle tab makes 100 attempts, a hidden tab makes none and a visible tab facing repeated connection failures makes 15. These counts exclude response time and browser timer throttling. The check also releases a stale response after hiding the tab and verifies the fresh label, input identity, selection and focus on return.

The [browser check](tests/hot.py) breaks the native source twice, dismisses the first notice and verifies that undo clears both failures without losing selection. The Harbour test places the trip note inside a named child frame. It holds a form response and a helper import, then lets each finish first in turn. The same input must keep its draft, selection and single listener while the label shows the updated destination and helper text. Removing the parent’s contents while both requests are pending must cancel the visit and dispose the listener. Restoring the parent must create a new note using the latest helper. The pinned watcher provides the update target. The combined navigation and component lifecycle is checked in Plasma.

The schedule check holds one state response, and then one accepted update. Repeated focus and visibility signals during either must queue just one follow-up. The test covers conditional requests, background tabs, restored timestamps, network errors and a simulated return from the back-forward cache.

For an additional Chromium check, set `PLASMA_CHROMIUM_SHELL` to the absolute path of the installed Chromium headless shell before running `python -B tests/hot_graph.py`. The check starts a temporary browser profile with control pipes. It waits for a trusted freeze event in a hidden tab, edits the helper without changing its size or modification time and resumes the document. It checks the same input, backward selection, module disposal, listener count and conditional requests. A freeze and resume can happen independently of the back-forward cache.
