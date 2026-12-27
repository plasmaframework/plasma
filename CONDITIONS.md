# Skip rendering with HTTP validators

Call `plasma.Validators.new(tag, modified)` after locating an existing representation and checking access. Supply its current quoted entity tag and, optionally, the modification time. Use an exact tag only if the bytes of that representation are identical for the same tag. Use a weak tag such as `W/"edition-3"` for equivalent content with different bytes.

In this handler, `X-Rendered` is set only when the application has built a new response. The [running example](tests/conditions.blood.in) uses a short string in place of a template.

```blood
fn edition(req: plasma.Request, tag: str, changed: std.time.Timestamp) -> plasma.Response {
    let .Ok(validators) = plasma.Validators.new(tag, .Some(changed)) else {
        return plasma.text("Invalid validator", 500)
    }
    if validators.check(req) is .Some(early) { return move early }
    let res = plasma.text("Current edition")
    let _ = res.set_header("X-Rendered", "yes")
    validators.attach(move res)
}
```

## Which response to send

`validators.check(req)` returns an early response for a failed precondition or an unchanged GET or HEAD. Otherwise it returns `.None`. Use `validators.attach(move res)` to apply the same validators to a freshly rendered representation. Both operations leave the application in charge of selecting a cache policy. The router uses `Cache-Control: no-store` by default. Set `Cache-Control` and [Vary](PREFERENCES.md) consistently on a cacheable response and its 304.

| Request | Condition | Response |
| --- | --- | --- |
| Any | No matching strong tag in `If-Match` | 412 |
| Any, without `If-Match` | The representation is newer than `If-Unmodified-Since` | 412 |
| GET or HEAD | Matching tag in `If-None-Match`, including a weak match | 304 |
| Other methods | Matching tag in `If-None-Match` | 412 |
| GET or HEAD, without `If-None-Match` | The representation has not changed since `If-Modified-Since` | 304 |

Evaluate the rows in order. Both early responses have an empty body. A single `*` in either tag field matches an existing representation. Missing and malformed dates and duplicate date fields are ignored. Date comparison uses whole seconds. The modification time is optional. Without it, only the tag fields participate.

Use a single quoted ASCII tag, optionally preceded by uppercase `W/`. Space, double quotes and control bytes inside a tag are invalid. `Validators.new` returns an error for an invalid server tag. The development state route uses the same checks when it can compute a validator for every registered file. A missing file still requires a fresh snapshot.

## Limits

- Check application errors, authentication and permissions first. An early 304 or 412 reveals metadata about an existing resource.
- For a write, check the current state inside the same transaction that applies the change. A successful check permits the operation. Return validators for the new state after it commits. The helper only evaluates the preconditions. It does not perform a write, isolate a transaction or handle a missing resource.
- Keep validators specific to the selected representation. A changed encoding, language or personalised value may require a different tag. Range requests and `If-Range` remain part of the [file handler](FILES.md).
- The [comparison](tests/conditions.py) checks 216 GET, HEAD, PUT and DELETE combinations per server against the pinned `IfMatch` and `IfNoneMatch` classes. It also exercises 13 date and precedence cases on Plasma. Six differences are explicit. Plasma requires quoted tags on the wire, rejects mixing `*` with tags as a match and preserves a comma inside a quoted value. The pinned classes add missing quotes, recognise a wildcard beside a tag and split even on a quoted comma.

The [list comparison](tests/conditions.py) adds 16 boundary checks. The two implementations agree in seven, including leading and trailing empty members and a quoted asterisk. A present but empty `If-Match` fails in Plasma and succeeds in Remix. Repeated wildcard lines, a wildcard alongside an empty field or a matching tag, and a matching tag alongside an unquoted one each fail to match on Plasma. Remix treats each of these four lists as a match for both headers.
