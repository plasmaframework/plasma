# Render a response

Install `chain.add(.Render(plasma.Renderer { origin: "https://app.example" }))` globally or on a named route. Use your configured public origin. The [complete application](tests/render.blood.in) includes a concurrent pipeline, a custom factory and a deferred child.

Call `req.render(node, init)` in the handler. The default `plasma.RenderInit {}` selects a 200 HTML response. Its `headers` accept a [RawHeaders](HEADERS.md) collection, including repeated Set-Cookie fields. Invalid status, status text or fields fail before sending a response. The optional `status_text` is available to in-memory callers and logging. The HTTP writer controls the status line.

## Choose a renderer

Use `.RenderWith(factory)` for request-specific settings. The factory receives a mutable request and returns a result containing a `Renderer`. A named factory sees the matched parameters and can read a previous binding with `req.renderer()`. Every new dispatch starts without a renderer. The factory may also bind typed [context values](README.md#middleware-and-form-actions). A failed factory ends entry with a 500 response. Completed outer layers still unwind.

The `RenderHost` service supplies application behaviour. Use its default for ordinary HTML. A custom layer can implement `custom` for a named renderer, `script` for a local asset catalogue or `on_error` for render failures. Install the service around the server and declare it on the worker layer. The service stays available to child tasks. The request holds only strings and serialisable context.

A custom renderer receives the selected name, the request, a `RenderNode` and the caller’s `RenderInit`. It can return any response or use `init.respond(bytes, media)`. The caller handles failed results. A response construction error is distinct from a failed render. Internal frame requests leave error reporting to their parent.

## Render nodes

Use `.Text` for HTML text, `.Number` for a numeric child and `.Empty` to emit nothing. Combine siblings with `.List` or supply the `children` of an `.Element`. Supply element names, attribute names, script content and URLs from trusted code. Values in ordinary quoted attributes are escaped. For an existing [template](DOCUMENTS.md) use `.Markup` with a `SafeHtml` value.

The renderer builds the shell before returning. A failed shell sends no partial markup. Outer hooks may still replace fields or append cookies. The result includes the doctype and the appropriate document or fragment marker. A request inside `with_csp` carries the document nonce. Use `inherit_csp_nonce` only with a value from a trusted enclosing document.

## Components and documents

Use `req.render_to_string(node)` for a complete string with no doctype, flush comment or frame URL context. Use `req.render_to_stream(node)` for an HTTP response with the flush boundary and pending work. Install the middleware and call `req.render(node)` to include the doctype. String rendering refuses unresolved frames.

Implement `RenderHost.component` to translate a component name, mutable `ServerHandle`, JSON properties and children into nodes. Call `handle.provide_value(value)` to make a value available to descendants. Read the closest matching provider with `handle.get(name)`. The handle carries an ID, current and top frame sources and the optional document nonce. Scope ends with the component. Supply distinct `Renderer.marker_seed` ranges when merging independently rendered fragments.

For a client component, supply an `entry` such as `/entry.js#Counter`. For local source URLs configure the asset server and implement `RenderHost.script`. Return a `ScriptEntry` with the public URL, any preloads and an optional import map. Use `RenderSlot` for additional named nodes passed to the client. Element, fragment, portal, frame, style and client entry descriptors have separate encodings. Object keys that resemble descriptors are preserved as data. The [generated consumer](tests/server_render.blood.in) renders a counter and passes a second component as a slot. The [browser check](tests/server_render.py) hydrates the same document with both clients.

Use `Element.props` for JSON attributes, boolean flags, controlled fields and inline styles. Put authored CSS objects in `styles` for generated, deduplicated class rules. The browser adopts these rules into its stylesheet. Use only trusted code for styles and scripts. A raw document in an iframe requires a `SafeHtml` in `srcdoc`. Use a trusted `.Markup` child for raw content. Raw markup strings in `innerHTML`, `outerHTML` or `srcDoc` properties fail.

Place a single `.ImportMap` in the document head. The renderer combines its entries with the asset catalogue, deduplicates preloads and reports conflicting addresses. Without a managed map the renderer emits only the additional entries after accounting for author-supplied import maps. A previously declared address takes precedence. Handle warnings with `RenderHost.on_warning`.

Generated import maps, style rules, module preloads and the document nonce marker inherit the request nonce. An authored script or style needs an explicit nonce attribute if the policy requires one. Never authorise script text from a request. Blood rejects invalid tag names, omits legacy VBScript URLs and keeps `__proto__` as an ordinary import specifier. The pinned renderer differs on those inputs.

### Convert an archived template

For offline conversion of an application-authored template, use `req.render_to_string(tree, .TrustedRemix35)` or `req.render_to_stream(tree, init, .TrustedRemix35)`. The installed server exports accept `{trustedMarkup:'remix-3.5.0'}` for the same operation. This setting is local to the call. The document middleware continues to use checked markup.

The option retains legacy URL text and allows spaces and leading digits in host names for byte comparisons. It leaves an own `__proto__` address out of a managed import map without invoking an inherited setter. Ordinary text and attribute values are still escaped. The option gives the author control over the resulting markup. Use it only with reviewed, fixed input, keep the result offline and never enable it using request data. Normal web applications should use the checked renderer.

## Resolve frames

`req.resolve_frame(src, options, cancelled, fetch)` accepts relative references. Set `FrameOptions.name` for a target or use `current` and `top` to describe an enclosing frame. The callback receives an absolute URL and an internal GET request. It decides whether the application serves that origin. It can call `router.fetch_document_child` for local routes. No network connection is opened automatically.

A child requests HTML with identity encoding. The resolver removes body fields, validators, range and connection settings. After a cross-origin hop it keeps only the two accept fields, the frame flag and the optional target. Credentials stay removed if a redirect returns to the original origin. The resolver follows at most 20 redirects, checks cancellation around each dispatch and requires HTML. An empty body on a non-success status is distinct from an absent body.

Use `res.as_frame(src, name)` for a trusted buffered child. Embed only content you trust in the parent document. For streamed updates, return a `.Deferred` node with fallback markup and implement `WorkerApp.frame` in the [streaming server](FRAMES.md). A `.Lazy` node records the source for the browser. The existing shell, frame count and source limits still apply.

## Verify

After building the CLI and installing the [development packages](CONTRIBUTING.md), run `python3 -B tests/render.py`. This replays the locked page and frame corpus, then starts a native server on loopback. Run `python3 -B tests/server_render.py` for the native component matrix. Run `python3 -B tests/module_packages.py --suite render --suite components` for the installed Fetch lifecycle, custom renderers and streaming boundaries.
