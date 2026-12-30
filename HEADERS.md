# Read and format HTTP fields

Use `plasma.RawHeaders.parse(text)` for a block of CRLF-separated application metadata. Read a name with `get`, list the lower-case names with `keys` or call `stringify` to get canonical field names in sorted order. The parser drops malformed lines. Values can contain Latin-1 characters. Repeated Cookie fields join with a semicolon and a space. Use `set_cookies()` to keep individual Set-Cookie lines, including commas in Expires.

Never copy an untrusted block straight to a socket. The request parser, `Response.set_header` and `Response.append_header` enforce the transport rules separately. Metadata parsing can retain fields such as Content-Length which the server controls on the wire.

## Combine fields

Start with `plasma.RawHeaders.new()` or parse a block. `set` replaces all values, `append` keeps the existing values and `delete` removes the field. For structured changes, pass a new value to `apply(name, .Some(value))` or combine another block with `merge`. These operations append list fields, keep Set-Cookie lines separate, preserve Cookie pairs and merge Vary names. They replace ordinary singletons. Use `apply(name, .None)` to delete a field.

The `edit_` methods receive a temporary typed value. For instance, `fields.edit_content_type { mut media => media.charset = .Some("utf-8") }` updates the charset of an existing media type. On return, Plasma writes the canonical value or deletes the field if it became empty. Even a read-only callback can normalise a value. Use `get` to inspect it unchanged. An invalid replacement returns false and leaves the original value intact. A retained copy cannot change a later replacement.

Use `edit_response_cookies` for the entire ordered list of Set-Cookie values. Add or change an individual cookie inside the callback. `edit_cookie` edits a request Cookie field instead. These operations never issue or validate a session.

## Edit metadata

Call `parse(text)` on a field type. Edit the returned value, then call `stringify()`. An empty struct represents an absent field. Attach a serialised value through the normal response methods and check their return values. The helpers deal with metadata only.

| Blood type | Use |
| --- | --- |
| `ContentType` | Inspect the first charset and boundary. Missing and explicitly empty parameters have different values. |
| `ContentDisposition` | Read the original name, filename and extended value. Use `preferred_filename()` for display. Treat filenames as untrusted data and generate separate storage keys. |
| `CacheControl` | Edit the 16 recognised directives. Check numeric ages before using them. Following the JavaScript reader, a missing number can produce NaN and an explicit empty value means zero. |
| `Cookie` | Preserve repeated pairs with `append`. Read the first with `get` or all with `get_all`. Use `set` to replace every occurrence at the first position. |
| `SetCookie` | Inspect or construct a single Set-Cookie line. Use `append_header` for each separate line. Use the [session policy](AUTH.md) to issue signed session cookies. |
| `ContentSecurityPolicy` | Parse a single policy or build one from ordered `PolicyDirective` values. `get` returns a copy. A failed `set` preserves the previous rule. The middleware handles per-request nonces. |
| `Vary` | Add, delete or test names case-insensitively. A wildcard replaces the list and prevents additions until removed. |
| `EntityTags` | Use `if_match` for strong matches and `if_none_match` for weak matches. The latter returns true when a tag matches. Keep [request preconditions](CONDITIONS.md) on the strict wire path. |

`ContentDisposition` understands common UTF-8, UTF-16 and Windows-1252 labels. It uses literal percent-decoded characters for unknown encodings. Node's TextDecoder recognises more legacy encodings. The metadata helper leaves the upload parser unchanged.

`SetCookie` recognises HTTP dates, ISO dates and RFC 3339 timestamps. Blood reads an old asctime date as GMT. The JavaScript Date constructor interprets it in the host time zone. The [comparison](framework/parity/blood-metadata.mjs) checks Sydney and UTC, then compares in UTC. Send explicit GMT dates. Ages are signed 64-bit seconds and timestamps must fit Blood's nanosecond range.

## Inspect ranges

`plasma.RangeHeader.parse("bytes=2-4,9-,-3")` recognises three members. Call `normalise(6)` to get two inclusive intervals, 2 to 4 and 3 to 5. Out-of-bounds members drop out. Relative order and overlap survive. Call `can_satisfy` separately to check the reference predicate. A nonzero suffix passes that predicate even for zero bytes, where normalisation returns no intervals.

A bad member invalidates the list. Decimal bounds compare before clamping to 9,007,199,254,740,991. This prevents a reversed pair of very large integers from becoming a valid one-byte request. The API uses unsigned offsets and rejects resource sizes above the JavaScript safe integer limit.

`plasma.ContentRange.parse("bytes 2-4/6")` returns a unit, start, end and length. For `bytes */6` the bounds are absent. For `bytes 2-4/*` the complete length is unknown. Use `ContentRange.checked(input)` to validate a structured initialiser and `stringify()` after editing the fields. Invalid positions produce an empty string. Content-Range numbers must fit an unsigned 64-bit integer. Compare interoperable values within JavaScript’s safe integer range.

## Resume a download

`plasma.IfRange` accepts a quoted strong entity tag or an exact HTTP modification date. Use `IfRange.date(stamp)` to format the date. `matches_millis` also accepts a signed epoch time in milliseconds. Like the JavaScript reader, it checks the shape of the date, ignores a weekday mismatch and can carry excess days into the following month. An empty value on the standalone helper represents an absent condition. The [file server](FILES.md) treats an explicitly empty wire field as invalid. It serves one satisfiable range and requires an explicit guarantee before using modification dates.

## Verify

Run `python3 -B tests/field_sets.py` for 506 aggregate operations and 480 initialisers for Range and Content-Range.

Run `python3 -B tests/weighted.py` for 756 [preference list](PREFERENCES.md#edit-standalone-fields) sequences and 288 date strings. Each date is checked with four different modification times.

Run `python3 -B tests/metadata.py` for 1,043 input and edit sequences across nine field classes, including invalid values and constructor options.

After [building the CLI and installing the reference packages](CONTRIBUTING.md), run `python3 -B tests/headers.py` and `python3 -B tests/files.py`. The former compares 192 raw blocks, 198 byte range cases, 78 Content-Range values and 18 If-Range conditions with the pinned [Remix modules](framework/parity/blood-headers.mjs). The latter checks a versioned file and its ordinary counterpart in memory, on both HTTP servers and from prepared snapshots.

## Use live fields in a browser

Import `SuperHeaders` and the individual classes from `plasma/headers` in the [typed packages](MODULES.md). The [album example](framework/parity/headers_example.mjs) combines multiple response fields. Getters return live objects. Removing or replacing a field detaches the previous object. The dedicated subpaths, such as `plasma/headers/accept`, share constructor identity with the root.

JavaScript clients use TextDecoder labels, Date, floating-point numbers and mutable references. Native values use the encodings and numeric ranges described above. For reproducible metadata between a browser and a Blood handler use UTF-8, GMT and integer byte positions within the safe range. Run `python -B tests/module_packages.py --suite http` to check both installed module loaders and three browser engines.
