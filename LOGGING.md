# Terminal output

A command can read its terminal once, format text independently and report write failures to the caller. The same code runs with the system or a captured standard stream.

```blood
fn report_ready() -> Result<(), str> needs { std.sys.Env, std.sys.Stdio } {
    let term = plasma.Terminal.system()
    let label = term.styles.format("Ready", ["bold", "green"]).unwrap_or("Ready")
    term.write_line(label)
}
```

`Terminal.system` checks standard input and output independently. Interactive mode requires both. A present `NO_COLOR` disables automatic styling. Otherwise `FORCE_COLOR` wins over CI, a dumb terminal and output redirection. Pass `.Some(false)` to force plain text. For explicit capabilities use `Terminal.new` with a `TerminalEnvironment` and `TerminalOptions`. A colour detection stream can differ from the output stream.

Use `write` or `write_line` for standard output and `error` or `error_line` for standard error. Cursor and erase operations always write their control sequences. Check `is_tty` before using them in a command that may feed a pipeline. Coordinates start at zero. `ansi_cursor_to` and `ansi_move_cursor` return the sequences without writing them.

`ansi_style` recognises the 43 modifier, foreground and background names used by Remix. For example, `blueBright` and `bgBlueBright` select different channels. When enabled, `styles.format` returns an error on an unknown style and restores outer formatting after nested spans. `strip_ansi` removes complete CSI and OSC sequences and leaves incomplete ones intact. Treat untrusted input separately before displaying it.

[The terminal comparison](tests/terminal.py) checks both injected streams and a compiled application run under four environments.

## Log an HTTP response

Wrap a handler with `AccessLogger.handle`. Provide `plasma.LogOutput.Console` alongside `std.sys.Host` at the entry point, or supply your own `plasma.LogOutput` layer. The same service is available inside the handler. The origin is the public HTTP(S) origin you configure. The logger ignores forwarding headers.

```blood
fn route(req: plasma.Request) -> Result<plasma.Response, str>
    needs { plasma.LogOutput, std.sys.Clock } {
    let options = plasma.LoggerOptions { format: "%dateISO %method %status %duration" }
    let .Ok(logger) = plasma.AccessLogger.new("https://example.org", options) else {
        return .Err("Invalid log origin")
    }
    logger.handle(req) { current =>
        if current.path == "/" { .Ok(plasma.text("Ready")) }
        else { .Ok(plasma.text("Missing", 404)) }
    }
}
```

An HTTP error such as 404 produces a line. When the handler returns `.Err` there is no response to log. A failed output service returns its error to the caller. Avoid retrying a completed write on a logging error.

The default format is `[%date] %method %path %status %contentLength`. Opt into a format appropriate for the route. **The default includes the query string.** Avoid `%url`, `%path`, `%search`, `%query`, `%referer` and any path containing private data on recovery or sign-in routes. The example above omits those fields. Control characters in request and response fields become `?`. Use a trusted format.

| Tokens | Meaning |
| --- | --- |
| `%date`, `%dateISO`, `%duration` | Local start with numeric zone, UTC start with milliseconds, elapsed wall-clock milliseconds |
| `%method`, `%status`, `%statusText` | Request method, numeric status, optional reason phrase |
| `%protocol`, `%host`, `%hostname`, `%port` | Public scheme with colon, authority, hostname, non-default port |
| `%url`, `%path`, `%pathname`, `%query`, `%search` | Public URL, target, path alone, or query including the question mark |
| `%referer`, `%userAgent`, `%contentLength`, `%contentType` | Request and response fields. Missing fields and unknown tokens give `-`. |

`AccessLogger.new` defaults to plain text. `AccessLogger.system` uses terminal detection. `LoggerOptions.colours` overrides either. `AccessLogger.message` accepts `LogResponse` metadata for adapters that know a reason phrase or content length. Plasma determines framing later, so the middleware leaves the length absent. Logging never buffers a stream. The [comparison](tests/logger.py) includes custom sinks, failed routes and four time zones.
