# Named frames and forms

A named frame lets a page refresh one part of its HTML. In Harbour, changing the number of adults updates the fare while the sailings, boarding details and your trip note stay in place.

```sh
plasma new harbour --stream
cd harbour
blood pkg fetch
plasma test
plasma dev
```

Open the address printed by the CLI. Choose three adults, then two. Back returns to the three-adult fare. Turn off scripting and follow **View full board** to try the same calculation as a normal page request. The sample fares and times are fictional.

## Render the first visit

A handler can return both a complete page and a fragment. Route `GET /departures` to this function and `GET /frames.js` to `req.frame_script()`. Put the classic script after the fallbacks and outside the view that navigation replaces.

```blood
fn departures(req: plasma.Request) -> plasma.Response {
    let late = req.query("when") == .Some("late")
    let time = if late { "10:30" } else { "09:00" }
    let src = if late { "/departures?when=late" } else { "/departures" }
    let markup = "<p>Next ferry at $time</p>"
    let page = plasma.Frames.new()
    let res = if req.frame_target() == .Some("times") {
        page.trusted(markup)
        page.fragment()
    } else {
        page.trusted("""
            <!doctype html><html lang="en-AU"><head><title>Departures</title></head>
            <body><main data-plasma-view="board">
            <h1>Departures</h1>
            <a href="/departures" data-plasma-nav data-plasma-target="times">Morning</a>
            <form method="get" action="/departures" data-plasma-nav data-plasma-target="times">
              <button name="when" value="late">Later ferry</button>
            </form>
            <div aria-live="polite">
            """)
        page.named("times", src, markup)
        page.trusted("</div></main><script src=\"/frames.js\"></script>")
        page.document()
    }
    let _ = res.set_header("Vary", "X-Plasma-Frame, X-Plasma-Target")
    res
}
```

`page.named(name, src, markup)` renders a div containing the supplied HTML. It makes no extra request on the first visit. Use `plasma.escape_html` for values from outside the application. Both the initial markup and the replacement HTML must come from a trusted renderer.

Use `page.lazy` for content that can wait until it approaches the viewport. Supply a usable fallback and a route that returns an HTML fragment for the named request.

```blood
page.lazy("conditions", "/conditions", "<a href=\"/conditions\">Check conditions</a>")
```

The first explicit reload or replacement cancels the pending visibility trigger. A browser without `IntersectionObserver` requests the source immediately. With scripting disabled, the fallback remains.

Names use 1 to 64 ASCII letters, digits, underscores, hyphens, dots or colons. Give every live frame a unique name. Sources in Blood are local paths starting with a single slash, up to 2,048 bytes. Pass the raw path, including query parameters. The builder escapes it for HTML. Named and lazy frames share the eight-frame response budget with blocking and deferred frames. Invalid names, duplicate names in one builder and invalid paths fail before the shell is sent.

The [request-aware script](FILES.md#built-in-scripts) negotiates gzip and validates a stored copy. The script is optional. Pages without the tag load no frame client.

## Choose what changes

- A link or form with `data-plasma-nav` updates the single matching `data-plasma-view` in a response from `page.document()`. Plasma updates the title, description, theme colour, robots, social metadata and canonical link. The original scripts, stylesheets and content security policy stay in effect.
- Add `data-plasma-target="times"` to update just that frame. A submit button can override its form’s target. A marked link can set `data-plasma-src` to fetch a different same-origin URL while its ordinary `href` stays in the address bar. Keep that address useful on a direct visit.
- `req.is_frame()` checks the `X-Plasma-Frame: true` request hint. `req.frame_target()` returns a valid `X-Plasma-Target` only on a frame request. These headers control rendering. Always apply the same authorisation, input validation and CSRF checks to fragment and document requests. When responses vary by these headers, include both in `Vary`.
- Named responses can use `page.fragment()`, an HTML snippet or a complete document containing exactly one matching named region. Use a frame builder to stream deferred children. A full-page visit needs a compatible document shell. The browser bounds each replacement at 256 KiB of UTF-8, including streamed packets.

Navigation requires a browser with Navigation API support including `sourceElement`. Unmarked controls, missing or ambiguous targets, downloads, external links, other browsing contexts and documents with a base element keep browser navigation. Back and Forward fetch the remembered destination with GET. Form bodies are never stored in history.

If you follow another marked GET while the previous visit is fetching its first HTML, Plasma replaces the unfinished history entry when the browser allows it. Back can then return to the last page you saw. A visit that already displayed its shell keeps its place even while deferred content is arriving. A POST still uses its original submission path.

Within one page, a fare change in Harbour leaves the timetable alone, even if the sailings are still arriving. Travel back from a different board and Plasma requests the complete board at the public URL. That restores the wharf, direction and fare together. Keep that URL capable of rendering the full page without the frame headers.

If the browser restores a page from its back–forward cache, an interrupted automatic lazy read can start again when its fallback is visible. Explicit reloads, completed reads and form submissions stay untouched.

## Handle a POST once

For a marked form, use `method="post"` with the usual controls, CSRF token and submit buttons. URL-encoded, multipart and plain-text requests use the browser’s successful controls. A submit handler that cancels the native event, including an optimistic action, retains control.

On validation failure return `page.fragment(422)` to the named target or `page.document(422)` to the top view. Compatible HTML validation responses render in place. For success, return HTML or a local `plasma.redirect("/departures", 303)`. Plasma translates a marked POST’s local 301, 302 or 303 into an empty, non-cacheable 204 with `X-Plasma-Redirect`. The browser then makes a GET. A top-level redirect replaces the current address. Named redirects leave the link or form address in history. Ordinary browser requests still receive the original redirect.

An incompatible top-level GET can fall back to a document load before the first shell commits. A failed POST never triggers a second submission. The runtime refuses 307 and 308 redirects on a write. A failed write, incompatible named response or server error leaves the previous HTML or the last committed fallback visible and emits `plasma:error` on `window`. Cancellation stops client-side work. A server may already have accepted a write.

## Use the browser API

The frame script provides `window.plasmaFrames.top` and `window.plasmaFrames.get(name)`. A missing or ambiguous name returns `undefined`. The handle follows a matching name and source across parent renders. Its `src` is the source for the next reload. Assigning a same-origin URL changes the source without starting a request.

```js
const times = window.plasmaFrames.get('times')
times.addEventListener('reloadStart', event => {
  event.finished.then(signal => {
    if (!signal.aborted) console.log('Timetable updated')
  }, error => console.warn(error.message))
})
await times.reload({ src: '/departures?when=late' })
await times.replace('<p>Checking the next ferry…</p>')
await times.reload()
```

`reload` accepts `src`, `method` (`get` or `post`), `body` (a `FormData`) and `encType`. It returns a promise for the request’s `AbortSignal`. A superseding request aborts the previous signal. The `reloadStart` event exposes `method`, `encType`, `formData`, `element`, `submitter` and `finished`. The current request emits `reloadComplete` on success or failure. Observe `finished` to distinguish failures and cancellations. When a new request takes over, the earlier event’s `finished` resolves with an aborted signal even if its fetch has yet to settle. A late response or error cannot replace the newer result.

`replace` accepts a trusted string or a `ReadableStream` of UTF-8 bytes. Replacement keeps the current source. Direct calls to `reload` and `replace` leave the address and history alone.

## Keep a draft across updates

Only the original script selects executable component modules with `data-plasma-module`. A component’s setup receives its nearest `frame` and the shared `frames` registry alongside `root`, `props`, `state` and `signal`. For example, this export can drive a button rendered inside a named frame.

```js
export function Refresh({ root, frame, signal }) {
  root.querySelector('button').addEventListener('click', async () => {
    try {
      await frame.reload()
    } catch (error) {
      if (!signal.aborted) root.querySelector('output').textContent = error.message
    }
  }, { signal })
}
```

Keep the component name and key stable to retain its live input, listeners and selection. Each parent component and named frame has its own key space. Nested children can receive fresh props, move or disappear without resetting a retained parent. Removed instances abort their signal. Duplicate keys in the same scope, a changed owner or an incompatible wrapper layout can require a fresh mount.

The update function returned by a component owns its ordinary DOM. Update text and attributes there and avoid rewriting the whole root when it contains child components. Plasma reconciles the marked children and frames. It does not diff arbitrary HTML or execute new modules from a fetched document.

The generated frame test also checks which entries survive Back and Forward after a failed document request, invalid UTF-8, an empty response and a shell displayed before its stream closes. It checks the original draft input and the sequence of GET requests separately from the Remix comparison.

## Verification

With the locked development packages, Playwright browsers and a fresh `bin/plasma`, run `python3 tests/frames.py` and `python3 tests/streams.py`. The first compares selected handle, form, navigation and lazy-loading behaviour with Remix 3.5.0, then checks Plasma-specific streaming, redirects, ownership and error paths. The first also interrupts a reload and a targeted visit with another GET. It checks a 422 fragment, a 500 error, a 409 with the wrong content type, a network failure, an interrupted write and a change of named target. Each case checks cancellation before the late results arrive, the next visit and the remaining history entries. Chromium also repeats the 500 and interrupted write cases without a navigation precommit hook. The second exercises the generated Harbour app with and without scripting. The comparisons cover these workflows only.
