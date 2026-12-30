# URL patterns

Use `plasma.UrlPattern` for links that can specify an HTTP or HTTPS origin. [Local routes](ROUTING.md) keep the origin-form checks on `Router.add`, `join_patterns` and `redirect`. Treat declarations as application code. A generated URL is neither an access check nor permission to fetch or redirect to that host.

## Compose and link

`UrlPattern.parse` accepts a leading slash, a path without one or a URL pattern. `http(s)` permits either protocol and generates HTTPS links. A colon names a single variable, an asterisk can span multiple labels or segments and parentheses make a group optional. An absent optional value drops its group. Supply an unnamed wildcard as `*`. The ordered Blood parameter list contains explicit strings. Give each key one value. Search fields can repeat.

```blood
fn check_links() -> bool {
    let .Ok(shop) = plasma.UrlPattern.parse("https://:team.example.org:8443/shop?view=grid") else { return false }
    let .Ok(album) = plasma.UrlPattern.parse("/albums/:id(.:format)?preview") else { return false }
    let page = shop.join(album)
    let values = [
        plasma.Param { name: "team", value: "blue" },
        plasma.Param { name: "id", value: "A/B.3" },
    ]
    let .Ok(url) = page.href(values) else { return false }
    let .Ok(local) = page.href(values, [], "https://blue.example.org:8443/shop/index") else { return false }
    url == "https://blue.example.org:8443/shop/albums/A%2FB%2E3?view=grid&preview=" &&
        local == "albums/A%2FB%2E3?view=grid&preview="
}
```

A child overrides each supplied origin component independently. A new hostname can therefore inherit the parent port. Joining preserves parsed optional groups even when removing a trailing slash empties one. Keep the joined value for subsequent operations. Its printed form can include `()`, which is invalid in a fresh declaration.

`parts()` returns the five serialised components. `source()` returns the canonical declaration. `captures()` lists names, kinds and optionality in source order, including duplicates. A hostname parameter cannot insert authority delimiters or a dot. A hostname wildcard allows dots. Path variables quote dots and slashes while a wildcard can include separators. A wildcard cannot introduce a dot segment.

Use `PatternError.kind` and `index` for syntax errors. The index counts UTF-16 code units for interoperability. `HrefError` supplies missing names or an offending value and character or segment. `message(pattern, params)` includes input values for a developer diagnostic. Keep that detail out of public responses and logs.

The [generated application](tests/url_patterns.py) runs the example and compares the installed package with native Blood, including nested optionals, link failures and the shared link corpus. JavaScript-specific getters, property inheritance, nullish values and string conversion belong to the [installed comparisons](tests/module_packages.py).

## Select a route

Use `pattern.match_url(input, base_url, ignore_case)` once, or build a reusable `plasma.UrlMatcher.new(ignore_case, limits)`. Both optional arguments default to case-sensitive matching and the bounds below. Register a string with `matcher.add(source, data)` or transfer an existing pattern with `matcher.register(move pattern, data)`. A failed registration leaves the matcher unchanged. The string label and stable zero-based index let an application keep typed data in its own table.

Call `match_url` for the best result and `match_all` for every candidate in descending order. Pass an absolute URL, or supply the base URL as the second argument. A malformed URL returns an error. An unsupported protocol or malformed percent-encoded path gives no match. The registration index breaks ties. For two results from the same URL, `a.compare(b)` gives 1 for more specific, 0 for tied and −1 for less specific. Different URLs return an error.

`hit.param("name")` returns the last named capture, with the path taking precedence over the hostname. Inspect `hostname` and `pathname` for every capture, including unnamed wildcards. Their spans are half open. Host positions count UTF-16 units in the decoded domain. Path positions count bytes in the canonical encoded path without its leading slash. The decoded value can contain a slash even when the route variable matches a single segment. Case-insensitive matching also lowercases captured path values.

`MatcherLimits` defaults to 65,536 UTF-8 bytes per pattern, 16,777,216 bytes across registrations and 1,000,000 work units per lookup. Both raw and canonical declarations must fit. `MatcherError` gives the limit, maximum and actual cost, or the underlying syntax error. Work measures traversal. The [comparison](tests/url_matches.py) checks precise boundary failures on simple paths. Complex alternatives and copying owned results can cost different amounts across engines. Keep the default bounds when porting a large route table.

The [Unicode table](runtime/url_case.blood) applies the default final-sigma rule. Check it with `node framework/parity/blood-url-case.mjs` from the repository root using Unicode 17.0.
