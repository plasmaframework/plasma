# Status table

`plasma_components` is a read-only Blood Web island. The native site and the
browser call the same [view](status.blood). The [island](island.blood)
exports the Blood Web mount, hydration, event, flush and close functions.
Each mounted table owns its filter and keyed rows.

## Supply records

Build a `plasma_components.Props` value with a non-blank table label and a
vector of `plasma_components.Row` values. Pass `std.json.encode(props)` as
the island state. The [example site](../site/pages.blood) shows the
`View.island_of` call with `plasma_components.init` and
`plasma_components.draw`. Include [status.css](status.css) in the page.

The equivalent JSON for a Folio table looks like this.

```json
{
  "label": "Projects",
  "links": true,
  "filter": "In review",
  "rows": [
    {"id": "cove", "title": "Cove packaging", "status": "In review"},
    {"id": "drift", "title": "Drift website", "status": ""}
  ]
}
```

- Omit `links` for a static sample. Set it to `true` where Folio serves
  `/p/<id>`. Each ID must be unique and contain 1–64 ASCII letters,
  digits, underscores or hyphens. Blank titles display as **Untitled**.
- The table preserves row order and lists statuses in order of first
  appearance. The initial `filter` matches an exact value. An empty string
  selects **No status**. Omitted, null or missing values select **All**.
- To restore the selection after a refresh, read `dataset.filter` from
  `.plasma-filters button[aria-pressed=true]` before closing the host.
  **All** omits this attribute. Each other button carries its raw value.
  Call the host's `close()` when removing or replacing a table.

Provide only records the visitor may see. Filtering happens locally, and
the island receives every row, including hidden ones. A static export
includes the full JSON in the page. The component accepts up to 750 rows,
240 UTF-8 bytes per title, 512 per status and 4 MiB of JSON. Malformed
input, unknown fields, duplicate IDs and invalid paths produce a text
alert with no controls or links.

## Check a prepared workspace

Use Blood 0.0.24 and `wasm-ld`. Run these commands at the workspace root.

```sh
blood check components/ site/
blood lint components/ site/
blood test --engine native components/status_tests.blood
mkdir -p target
blood build plasma_components.root -o target/components.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
```

From the Plasma checkout, run
`python -B blood/integrations/blood-web/tests/components.py WORKSPACE`
with Playwright and its browsers installed. The test loads the compiled
module and the pinned DOM host in Chromium, Firefox and WebKit. It checks
keyboard filtering, row identity, simultaneous tables, disposal, invalid
input and a full workspace at phone width.
