# HTML documents and redirects

Choose `plasma.html(markup)` for fragments. It leaves the supplied markup alone. Use `plasma.html_response` for a whole document. It supplies the doctype when needed and defaults to status 200 and `text/html; charset=UTF-8`.

If a handler finishes with a large trusted string, use `plasma.html_owned(move markup, 200)`. It has the same defaults and output as `plasma.html(markup)` and transfers the owned heap buffer into the response. Both leave the bytes alone. Neither helper escapes the markup or adds a document wrapper. [Cirrus](cirrus/pages.blood) prepares its wrapper with the [template](cirrus/view.blood), then sends each rendered page this way. Keep the borrowing helper when the string is still needed.

## Keep text separate from markup

`plasma.SafeHtml.template(parts, values)` alternates trusted template fragments with values. There must be one more fragment than value. The [consumer](tests/documents.blood.in) builds an italic label with `plasma.SafeHtml.template(["<i>", "</i>"], [.Text(row.value.clone())])`. If the value is `<note>`, the result is `<i>&lt;note&gt;</i>`.

Use application constants for the fragments. Put dynamic text in `.Text`. This escapes ampersands, angle brackets and both quote characters for HTML text or quoted attributes. Use a separate URL policy for links. Keep untrusted text out of script and style contexts.

| Value | Rendering |
| --- | --- |
| `.Markup(rendered)` | Insert an existing `SafeHtml` value once. |
| `.Bool`, `.Number` | Use the web spelling. |
| `.Empty` | Omit a missing or null value. |
| `.List(items)` | Preserve order through nested lists, without a separator. |

Use `SafeHtml.text` to escape plain text without a template. `HtmlValue.is_safe()` recognises only a wrapped markup value. An application cannot construct the wrapper by filling in a string field. `SafeHtml.raw` skips escaping throughout its values, including lists. Reserve it for already trusted HTML.

To reuse a result with named fields or [frames](FRAMES.md), call `fields.safe(name, value)` or `page.safe(value)`. The named renderer's `render_safe` method returns the same wrapper. Call `as_str()` when you need a borrowed view of the markup.

## Send a document

Pass an `HtmlBody` to `html_response`. An optional status and [header collection](HEADERS.md#combine-fields) follow the body. The function returns a result. Handle invalid fields and invalid statuses before sending it. The status must be 200 to 599 and allow a response body. Supplied content types take precedence. Repeated Set-Cookie lines remain separate.

- `.Markup(value)` accepts a rendered template. `.Text(value)` expects a complete HTML string from trusted code. Both preserve existing markup including a doctype preceded by whitespace.
- `.Buffer(bytes)` decodes UTF-8, consumes an initial byte order mark and replaces invalid sequences. `.Blob(bytes)` preserves the original bytes and is held in memory.
- `.Stream(source)` uses the [concurrent producer](README.md#stream-a-body). Only the first chunk determines whether to add a doctype. If the doctype spans two chunks, a complete one is added before the split prefix. An empty stream sends only the doctype. The first input can be empty. Subsequent empty chunks or any input larger than 16 KiB abort the transfer. HEAD skips the producer.

The native writer applies backpressure. It can already have delivered bytes that an eager JavaScript stream drops from its internal queue on error. Both signal failure. The [comparison](tests/documents.py) records the difference separately and compares individual chunks under the same read order.

## Queue document chunks

Use `plasma.HtmlStream.new()` when an upstream renderer can write ahead of its reader. Pass each byte slice to `enqueue` and call `close` at the end. An empty stream still delivers the doctype. Only the first input affects the doctype check. Later empty chunks remain observable. The defaults allow 1 MiB including the added doctype and 256 unread chunks. Pass a byte limit and a chunk limit to the constructor to change them. A full queue leaves the original input with the producer, so it can retry after the reader makes space.

`read()` returns `.Data(bytes)`, `.Waiting`, `.End` or `.Failed(reason)`. An upstream `fail_with(reason)` drops queued bytes and preserves the failure on every subsequent read. A reader can `cancel(reason)` and the open producer can check `cancelled()` before writing again. After closing a complete, unread queue, use `response(status, headers)` to transfer it to a buffered document. Use the concurrent producer above for incremental network delivery.

## Set a redirect

For ordinary form actions use `plasma.redirect("/saved", 303)`. It accepts local absolute paths and redirect status codes only. `plasma.trusted_redirect` is the general response constructor for a destination controlled by your application. It accepts a serialised URL, defaults to 302, preserves an explicit Location field and returns an empty body. It accepts any valid response status. Browsers only follow applicable redirects. Keep any caller-supplied destination on the checked local path.

## Verify

Build the CLI and [install the locked comparison packages](CONTRIBUTING.md). Run `python3 -B tests/documents.py` from the checkout root. It compares 864 template, body and redirect cases, 97 streamed bodies, 186 queue schedules, disconnects and failure paths. A consumer compilation check confirms that the markup wrapper is private. Run `python3 -B tests/streams.py` for the Harbour integration.
