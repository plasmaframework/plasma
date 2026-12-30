# Multipart readers and file callbacks

Use [the upload server](UPLOADS.md) for ordinary HTTP attachments. For a caller-owned stream, Plasma also provides an incremental reader. It has no filesystem access and creates no staging files.

## Pull parts

For a complete byte slice, call `plasma.parse_parts(body, boundary, limits)`. Each `MultipartPart` has `headers`, `bytes` and a fallible UTF-8 `text()` method. `PartHeaders` exposes the lower-case field map, optional name, filename, media type and `is_file()`. Repeated fields join with a comma and a space in this reader. The HTTP attachment parser rejects repeated disposition and content type fields.

For chunked input follow the [native example](tests/parts.blood.in).

1. Create `plasma.MultipartReader.from_type(content_type, limits)` and `std.bytes.Bytes.new()`. If the source distinguishes an absent body from an empty stream, supply `has_body` as the third argument. For an explicit boundary use `MultipartReader.new`.
2. Append the next input to the same buffer. Call `reader.read(mut pending, last)` repeatedly. The reader consumes only decided bytes. Leave the rest in the buffer.
3. On `.Header(meta)` choose a destination. On `.Data(bytes)` process the owned bytes or discard them. The maximum data event is 64 KiB. On `.EndPart` finish that part. A consumer can pause between events or drop the reader and close the source to cancel.
4. On `.More` append a new chunk. At EOF pass `last = true` on each call until `.Finished`. Treat any error as terminal. A closing marker may be followed by invalid bytes. Defer publication until the entire input has passed.

Use `UploadLimits` to cap each part, aggregate content, header size and part count. The raw reader counts unnamed parts and leaves the separate named file count to the form consumer. Bound raw input, elapsed time and buffer growth at the source. A marker must use 1 to 70 printable ASCII bytes. An application interpreting the metadata must define its own rules for duplicates and untrusted names.

## Handle named files

Register `.Multipart { handler: .Some(process_file) }` before method override. A callback takes an `Upload` and returns `Result<plasma.UploadChoice, str>`. Choose `.Keep`, `.Skip`, `.Text(reference)` or `.Replace(file)`. The key and position come from the original field. See [the generated consumer](tests/upload_choices.blood.in) for all four choices. For URL-encoded submissions the `.Form` layer also accepts `max_total_size` in raw bytes.

The callback runs in submission order after the complete form has passed, once per named file. Use `size()` for staged files. Their bytes live in request-owned temporary storage. Perform filesystem work inside the authorised action. To transform an existing form directly, use `map_uploads(handler, cancelled)`. It retains the original form if any callback fails. This does not roll back side effects in application code.

Unsuppressed callback failures return a generic 500. Suppression replaces the form with an empty form. Size and count failures still return 413. For a truncated payload the HTTP parsers charge all bytes that cannot be a delimiter. The [middleware replay](tests/upload_choices.py) checks two cases where the reference still holds a short final chunk, returning a parse error or an empty form.

## Work with Web streams

The [typed packages](MODULES.md) expose `plasma/multipart-parser`, `plasma/form-data-parser` and `plasma/middleware/form-data`. Append `/future` for a streaming reader. Each streamed body can be consumed once. After reading it, return a replacement file or storage reference. Advancing drains an unused body. A separate `plasma/multipart-parser/node` adapter accepts Node readables in the development package only.

Run `python -B tests/parts.py`, `python -B tests/upload_choices.py` and `python -B tests/module_packages.py --suite forms` for the direct comparisons. The HTTP tests remain separate.
