# Lazy files and snapshots

Use a lazy file when a handler only needs part of a local file, or wants to join bytes from several sources without loading them all first. Use [staged uploads](UPLOADS.md) for untrusted input and [file responses](FILES.md) to serve a document root.

## Select bytes

`plasma.open_lazy_file(path)` records the current byte length and modification time in milliseconds and looks up the media type by path. Optional arguments override the name, media type and modification time. The default name is the supplied path. Set a public name before exposing metadata.

`file.slice(plasma.BlobRange { start: -1024 })` returns a `LazyBlob` containing at most the final KiB. An optional end is exclusive. Both ends count backwards from the source size for negative indices. Reversed ranges are empty. The slice has its own media type, empty by default, and carries no filename or timestamp.

Build a payload from `LazyBlob.from_text`, `LazyBlob.from_bytes` or a file slice. Call `payload.append(move part)` for each additional part. Slices copy just the selected memory. They retain path and byte offsets for disk regions. The example below reads a bounded preview within a filesystem provider.

```blood
let file = plasma.open_lazy_file("notes.txt")?
let first = file.slice(plasma.BlobRange { end: .Some(256) })
let preview = first.text(256)?
```

Use `blob.size()` to budget, `blob.bytes(limit)` for complete bytes or `blob.read_chunk(offset)` for at most 64 KiB by default. Text decoding removes a leading UTF-8 byte order mark and replaces invalid sequences. A byte limit can split a character. Complete reads over their limit return `SaveError.Storage`.

## Choose the lifetime

Use application-controlled paths with trusted parent directories. A disk extent opens its current regular file on demand and refuses a symlink at the leaf. A shortened or unreadable region fails. A path may point to different data on a later read. Keep the source alive for the duration of the operation.

- `blob.save(path, cancelled)` writes in chunks of at most 64 KiB and replaces the destination atomically with owner-only permissions. The parent must already exist. A failed or cancelled copy leaves an earlier destination intact.
- `blob.write_path(path, cancelled)` opens and truncates a regular file in place. This keeps its inode and permission bits. New files request owner access only. Avoid an input backed by the destination itself. Failure after the truncate can leave an empty or partial file.
- `blob.write_to(move fd, cancelled)` takes ownership of an open descriptor. It closes on success, error or cancellation. A receiver can see a partial write. Both operations keep the source descriptor open for each disk extent. A rename during a long copy cannot splice in the replacement. In-place edits can still change unread bytes.
- `plasma.MemoryFileStore.new(capacity)` bounds the sum of stored payload bytes. Budget separately for keys, metadata and temporary copies. `put(key, file)` materialises a snapshot and returns metadata. `set` discards the metadata. A failed replacement preserves the previous value. `get` borrows a file. `has`, `used_bytes` and `remove` inspect or release storage.

`list_keys(prefix, limit, cursor)` and `list` use insertion order. Pass a page's cursor to continue. Replacement preserves position, reinsertion after removal goes last and a missing cursor key exhausts the listing. Keep the store with one owner or serialise access.

For browser streams use `plasma/lazy-file`, `plasma/file-storage` and `plasma/file-storage/memory` from the [typed packages](MODULES.md). Reproduce the native comparisons with `python -B tests/lazy_files.py` and the installed API checks with `python -B tests/module_packages.py --suite files`.

## Exchange a storage directory

Use `DirectoryFileStore.open(directory)` for a dedicated, application-controlled directory shared with `plasma/file-storage/fs` or an existing Remix file store. Keep the single-record [upload store](UPLOADS.md) for atomic replacements. Never mount the storage directory as a public asset tree.

- `put(key, file, cancelled)` returns the newly opened lazy file. `set` skips readback. Keys can contain slashes or be empty. The UTF-8 key determines a two-digit subdirectory, a hexadecimal SHA-256 filename and paired `.dat` and `.meta.json` records. The metadata includes the original key. `file.modified_ms()` retains fractional milliseconds. Set both parts of a timestamp together with `file.set_modified_ms(value)`.
- Serialise access to each key across readers and writers. Both records finish staging before the data and then the metadata are renamed. `DirectoryWriteError.ContentPublished` means the content rename succeeded but the metadata rename or readback failed. Inspect both records before serving or retrying. `has` checks for a metadata record. `get` needs both files. `remove` deletes the records that remain.
- New files request mode 0600. The default `.Preserve` retains existing POSIX permission bits separately and uses the metadata mode if the content went missing. Choose `.Private` to request 0600 on replacement. Use regular files with one link. A malformed metadata record, a mismatched key digest or metadata over the [storage limit](runtime/file_store.blood) fails a read.
- `list(prefix, limit, cursor)` and `list_keys` use Blood's filesystem service order. The defaults select all keys with at most 32 results. A cursor holds the last digest and is exclusive. An absent digest exhausts the page. Keep the directory and the ordering method stable during pagination.
- To exchange cursors on the same host, use `list_native` and `list_keys_native` for OS directory order. `remove_native` additionally retires an empty directory after removing a complete pair. These three methods need a `plasma.DirectoryHost` provider.

On a POSIX host, copy [the adapter](adapters/posix/directories.blood) into your app package, adjust `namespace app` if necessary and add `ffi: Ffi {}` to the app manifest. The [example](tests/directory_files.blood.in) uses `provide { std.sys.Host, std.os.Libc, PosixDirectories }`. Keep the application’s native permissions separate from the `plasma` dependency. Neither ordinary storage methods nor [external consumers](tests/installed.py) require a native grant on that dependency. If empty directory removal fails, the file and metadata may already be gone.

Run `python -B tests/directory_files.py` for bidirectional reads, writes, cursor paging, mode retention, cancellation, missing data and concurrent writers to separate keys.

## Serve a file

Call `file.respond(req)` within the filesystem provider and handle the returned `Result<Response, str>`. This helper follows the Fetch file response rules. The caller checks the request method and permissions. Use trusted names and media types. Never serve an upload inline solely on the strength of its supplied metadata.

`FileResponseOptions` defaults to `etag: .Weak` using size and modification time, `last_modified: true` and no explicit cache policy. Set `cache_control` to supply one. Range requests default to non-compressible media. The MIME catalogue classifies generic binary data as compressible. Set `accept_ranges: .Some(true)` for resumable binary downloads. The [mounted file handler](FILES.md) keeps its original policy.

- Choose `etag: .Disabled` to omit the tag. With weak or disabled tags a HEAD, matching condition or invalid range can finish before opening the source. `reply.known_length()` reports the transport's known body size, including a HEAD representation. Streaming and bodyless replies can return `.None`.
- Choose `etag: .Strong` for SHA-256 by default. `digest` also accepts SHA-384, SHA-512 and a legacy SHA-1 choice for interoperability. To supply an application digest, use `respond_with(req, options, digest)`. This callback receives the complete snapshot once and returns an unquoted tag or an error. The same snapshot supplies the response bytes.
- A strong digest needs the whole file even on HEAD. Otherwise only the selected bytes have to fit the read limit. Set `max_bytes` to reduce the native 16 MiB ceiling. Timestamps must fit Blood's nanosecond representation when Last-Modified is enabled.
- In a browser use `createFileResponse` from `plasma/response/file`. The Fetch response can pass through an arbitrary source stream. Its optional digest callback receives the file itself. The [comparison](tests/lazy_responses.py) checks native and lazy representations against the same inputs.
