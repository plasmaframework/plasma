# Choosing a response for a request

Read the request's `Accept`, `Accept-Language` or `Accept-Encoding` fields when the application can serve several versions of a response. Tell caches which fields changed the choice with `vary_on`.

`req.preferences(.Language)` parses all language fields together. This example requires a positive match. A missing preference list therefore produces a 406. To provide a default, handle the absent field in the application before asking for a preferred language. Keep the `Vary` field on that default response as well.

```blood
fn article(req: plasma.Request) -> plasma.Response {
    let .Ok(prefs) = req.preferences(.Language) else { return plasma.text("Invalid language list", 400) }
    let res = if prefs.preferred(["en-AU", "fr"]) is .Some(lang) {
        let selected = plasma.text(if lang == "fr" { "Bonjour" } else { "Hello" })
        let _ = selected.set_header("Content-Language", lang)
        move selected
    } else { plasma.text("No translation", 406) }
    let _ = res.vary_on("Accept-Language")
    move res
}
```

## Understand the choice

| Field | HTTP header | Matching behaviour |
| --- | --- | --- |
| `.Media` | `Accept` | Match the type and subtype. Either part can be a wildcard. The weight of `text/*` overrides `*/*` for `text/html`. |
| `.Language` | `Accept-Language` | Keep the longest matching sequence of complete subtags. Either side can be shorter. `en` matches `en-AU`, but `en-US` and `en-AU` differ. |
| `.Encoding` | `Accept-Encoding` | Use an explicit coding or the wildcard. Identity can be acceptable without having a weight for ranking. |

Field names and supported values are case insensitive. When a range appears more than once, the last occurrence supplies its weight. An exact match takes precedence, including a weight of zero. Equally specific matching ranges use the larger weight. The first `q` parameter on each range sets its weight. Later `q` parameters on that range are ignored, even if their values are invalid. Other parameters do not affect the choice.

- `prefs.quality(value)` returns the quality in thousandths. `q=0.35` scores 350. An unlisted value with no wildcard or prefix match scores zero.
- `prefs.accepts(value)` checks for a positive weight. For encodings the result is also true for `identity` if neither `identity` nor `*` appears.
- `prefs.preferred(offers)` returns a positively weighted offer or `.None`. Ties keep the order of the options passed by the caller. The result keeps the spelling of the selected offer.
- `res.vary_on(name)` combines existing `Vary` lines, deduplicates names and preserves their first spelling and order. `*` absorbs other names. Supply one header name per call. Invalid input returns `false` without changing the response.

Use `AcceptField.name()` on a field value to get its header name. Selecting an encoding does not compress the response. The [file and public JSON helpers](FILES.md) have their own coding policy. For example, the public JSON helper can use gzip when it is allowed but has a smaller weight than identity. Ranking those two explicit offers with `preferred` selects identity.

## Limits and comparison

The parser accepts up to 8,192 bytes of ASCII values across the named fields, with at most 128 non-empty ranges including duplicates. Malformed ranges, unclosed quotes and an invalid first weight return an error. Callers supply the available offers. Invalid offers do not match. Use plain media types without parameters as offers. Language matching uses alphanumeric subtags and does not canonicalise locale aliases.

The [comparison](tests/preferences.py) exercises a generated server on both native HTTP adapters. It checks 441 matching combinations of preferred offer, acceptance, weight and `Vary` against the four header classes in Remix 3.5.0. The score corresponds to `getWeight` multiplied by 1,000 and rounded. The API does not expose JavaScript's mutable weighted maps.

Six additional cases accept a weight in Remix that Plasma rejects. These include leading-dot, hexadecimal, quoted, out-of-range and overprecision values. Plasma interprets an uppercase `Q` as a weight parameter. The pinned classes ignore it. An eighth case includes a quoted comma in a media parameter. Plasma reads the entire parameter and the following weight, whereas Remix splits the field at the comma. The tests also cover limits, malformed fields and the translated response above.

A ninth difference concerns repeated weights. For `gzip;q=0.5;q=oops` both implementations score 500. For `gzip;q=oops;q=0.5` Plasma rejects the field. Remix gives the offer a non-numeric weight and leaves it unselected.

Three more cases cover invalid names in an existing `Vary` field. Remix keeps `Bad Name` or drops it if it sees `*`. Plasma returns `false` and leaves the original fields intact, including when the wildcard comes first.

## Edit standalone fields

Use `plasma.WeightedHeader.parse(.Media, "text/*, text/html;q=0")` to read editable application metadata. Supply `.Language` or `.Encoding` for other choices. Use `from_items` with a slice of `Weight` values for structured input. An omitted weight defaults to 1.

- Read `names()`, `weights()` or `entries()` in descending order. `get` returns only an explicitly listed weight. `get_weight` also resolves wildcards and related language tags. Both use floating-point values.
- `set` updates a name and sorts again. `delete` removes one and `clear` removes them all. Use `stringify` to write the current ordering.
- `preferred` keeps the caller’s original spelling. `accepts` honours the implicit identity coding separately.

This reader follows the loose metadata API. Only lower-case `q` introduces a weight. A malformed number can yield NaN. Its ordering against other values is a JavaScript engine detail. The [editing test](tests/weighted.py) exercises all 120 orders of four numbers and one invalid value for each class. Use finite weights for predictable ordering, especially in long lists. Use the bounded request reader above on incoming HTTP requests.
