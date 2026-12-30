# Read a TAR stream

Use `plasma.parse_tar_header(block)` for a single 512-byte header. For an uncompressed archive, create one `plasma.TarParser.new()` and feed it every byte, including padding. It buffers incomplete headers and extension records. File content stays in the supplied input slice.

The following function checks a chunk and records the names of the files and directories it encounters. A handler can instead write each body prefix to an application-owned sink and stop reading until the sink is ready.

```blood
fn inspect_chunk(mut parser: plasma.TarParser, data: [u8], mut names: Vec<str>)
    -> Result<(), plasma.TarError> {
    let at = 0u64
    while at < data.len {
        let step = parser.read(data[at..])?
        match step.event {
            .Header(info) => names.push(info.name.clone()),
            .Body(_) => {}, // The bytes are data[at..at + step.consumed].
            .More => {},
        }
        at += step.consumed
    }
    .Ok(())
}
```

After the last chunk call `plasma.TarParser.finish(move parser)`. Only publish results after this succeeds. A final partial header is tolerated. Missing body bytes or padding are errors. Empty entries and directories have no body events. Otherwise `.Body(true)` marks the last bytes of an entry. To cancel, drop the parser, release the source and discard any staged output.

## Choose limits and names

- `TarOptions` defaults to 2 MiB per entry, 20 MiB of raw input including trailing bytes and 5,000 headers including extensions. Two consecutive zero blocks end the entries. All later input still counts towards the byte budget.
- A global PAX field can apply to many files. Native parsing charges the decoded key and value lengths plus two bytes per field for each global and local set applied. The default `max_expanded_metadata` is 64 MiB. Supply a smaller limit for constrained workers. This budget is separate from allocator overhead.
- USTAR prefixes, GNU long paths and PAX overrides apply before checking entry names and link targets. Set `allow_unknown_format` to `false` to require recognised magic. Native fixed names support UTF-8, Windows-1252 and both byte orders of UTF-16. Size fields must be non-negative safe integers.
- The default `.Relative` policy checks names and link targets lexically. Use `.Preserve` only to inspect arbitrary metadata. Neither policy authorises filesystem access. Never use a name or link target as a destination. The parser does no extraction.

The [typed package](MODULES.md) also provides `plasma/tar-parser`. Use `parseTar(source, options, handler)` with byte arrays, iterables or streams. Handlers can overlap. Consume each body at most once. Set limits before reading. Test with `python -B tests/tar_files.py` and `python -B tests/module_packages.py --suite tar`.
