# Blood fixture imports

The 51 fixtures import **59 distinct public paths**. The installed manifests for `remix@3.5.0` and `@remix-run/ui@0.16.0` declare 131 paths, including types and both package manifests.

This is a source index. An import cannot establish that a test ran or that Plasma matches its behaviour. See [the comparison notes](PARITY.md) for the checks and their limits.

## Direct references

Each row links a fixture named by a Python test to its static imports and literal dynamic imports. Computed imports are counted separately. The index skips re-exports, transitive dependencies, file reads, browser aliases and code embedded in strings.

| Fixture | Test | Public imports | Computed imports |
| --- | --- | --- | ---: |
| [actions.mjs](framework/parity/actions.mjs) | [actions.py](tests/actions.py) | `remix/data-schema`, `remix/data-schema/form-data`, `remix/middleware/form-data`, `remix/response/redirect`, `remix/router`, `remix/routes` | 0 |
| [blood-actions-live.mjs](framework/parity/blood-actions-live.mjs) | [actions_live.py](tests/actions_live.py) | `remix/middleware/form-data`, `remix/response/redirect`, `remix/router` | 0 |
| [blood-actions.mjs](framework/parity/blood-actions.mjs) | [chains.py](tests/chains.py) | `remix/form-data-parser`, `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/response/redirect`, `remix/router`, `remix/routes` | 0 |
| [blood-auth.mjs](framework/parity/blood-auth.mjs) | [auth.py](tests/auth.py) | `remix/auth`, `remix/cookie`, `remix/middleware/auth`, `remix/middleware/cors`, `remix/middleware/csp`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-choices.mjs](framework/parity/blood-choices.mjs) | [choices.py](tests/choices.py) | `@remix-run/ui/autocomplete`, `@remix-run/ui/combobox`, `@remix-run/ui/select` | 0 |
| [blood-conditions.mjs](framework/parity/blood-conditions.mjs) | [conditions.py](tests/conditions.py) | `remix/headers/if-match`, `remix/headers/if-none-match` | 0 |
| [blood-controls.mjs](framework/parity/blood-controls.mjs) | [controls.py](tests/controls.py) | `@remix-run/ui/accordion`, `@remix-run/ui/button`, `@remix-run/ui/tabs`, `@remix-run/ui/toggle` | 0 |
| [blood-counts.mjs](framework/parity/blood-counts.mjs) | [counts.py](tests/counts.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-create-many.mjs](framework/parity/blood-create-many.mjs) | [create_many.py](tests/create_many.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-dialogs.mjs](framework/parity/blood-dialogs.mjs) | [dialogs.py](tests/dialogs.py) | `@remix-run/ui/dialog` | 0 |
| [blood-draft-journal.mjs](framework/parity/blood-draft-journal.mjs) | [draft_store.py](tests/draft_store.py) | — | 1 |
| [blood-drafts.mjs](framework/parity/blood-drafts.mjs) | [drafts.py](tests/drafts.py) | — | 1 |
| [blood-files.mjs](framework/parity/blood-files.mjs) | [files.py](tests/files.py) | `remix/middleware/compression`, `remix/middleware/static`, `remix/response/file`, `remix/router` | 0 |
| [blood-filtered-writes.mjs](framework/parity/blood-filtered-writes.mjs) | [filtered_writes.py](tests/filtered_writes.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-find-many.mjs](framework/parity/blood-find-many.mjs) | [find_many.py](tests/find_many.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-frame-components.mjs](framework/parity/blood-frame-components.mjs) | [frames.py](tests/frames.py) | — | 0 |
| [blood-frames.mjs](framework/parity/blood-frames.mjs) | [frames.py](tests/frames.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-hot-suspension.mjs](framework/parity/blood-hot-suspension.mjs) | [hot.py](tests/hot.py) | — | 0 |
| [blood-hot.mjs](framework/parity/blood-hot.mjs) | [hot.py](tests/hot.py) | `remix/assets` | 0 |
| [blood-json-actions.mjs](framework/parity/blood-json-actions.mjs) | [json_actions.py](tests/json_actions.py) | `remix/middleware/form-data`, `remix/router` | 0 |
| [blood-key-writes.mjs](framework/parity/blood-key-writes.mjs) | [key_writes.py](tests/key_writes.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-listbox.mjs](framework/parity/blood-listbox.mjs) | [listbox.py](tests/listbox.py) | `@remix-run/ui/listbox` | 0 |
| [blood-lookup.mjs](framework/parity/blood-lookup.mjs) | [lookup.py](tests/lookup.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-menus.mjs](framework/parity/blood-menus.mjs) | [menus.py](tests/menus.py) | `@remix-run/ui/menu`, `@remix-run/ui/popover` | 0 |
| [blood-migrations.mjs](framework/parity/blood-migrations.mjs) | [migrations.py](tests/migrations.py) | `remix/data-table/migrations`, `remix/data-table/sqlite` | 0 |
| [blood-mysql.mjs](framework/parity/blood-mysql.mjs) | [mysql.py](tests/mysql.py) | `remix/data-table`, `remix/data-table/migrations`, `remix/data-table/mysql` | 0 |
| [blood-notices.mjs](framework/parity/blood-notices.mjs) | [notices.py](tests/notices.py) | `@remix-run/ui/toast`, `@remix-run/ui/tooltip` | 0 |
| [blood-outbound.mjs](framework/parity/blood-outbound.mjs) | [outbound.py](tests/outbound.py) | `remix/node-fetch-server`, `remix/router`, `remix/routes` | 0 |
| [blood-pattern-join.mjs](framework/parity/blood-pattern-join.mjs) | [pattern_join.py](tests/pattern_join.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/join`, `remix/route-pattern/match`, `remix/route-pattern/specificity`, `remix/router` | 0 |
| [blood-postgres.mjs](framework/parity/blood-postgres.mjs) | [postgres.py](tests/postgres.py) | `remix/data-table`, `remix/data-table/migrations`, `remix/data-table/postgres` | 0 |
| [blood-predicates.mjs](framework/parity/blood-predicates.mjs) | [predicates.py](tests/predicates.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-preferences.mjs](framework/parity/blood-preferences.mjs) | [preferences.py](tests/preferences.py) | `remix/headers/accept`, `remix/headers/accept-encoding`, `remix/headers/accept-language`, `remix/headers/vary` | 0 |
| [blood-projection.mjs](framework/parity/blood-projection.mjs) | [projection.py](tests/projection.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-public-json.mjs](framework/parity/blood-public-json.mjs) | [public_json.py](tests/public_json.py) | `remix/middleware/compression` | 0 |
| [blood-query.mjs](framework/parity/blood-query.mjs) | [routing.py](tests/routing.py) | `remix/router` | 0 |
| [blood-related-nested.mjs](framework/parity/blood-related-nested.mjs) | [nested.py](tests/nested.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-relations.mjs](framework/parity/blood-relations.mjs) | [relations.py](tests/relations.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-route-resources.mjs](framework/parity/blood-route-resources.mjs) | [resources.py](tests/resources.py) | `remix/router`, `remix/routes` | 0 |
| [blood-routing.mjs](framework/parity/blood-routing.mjs) | [routing.py](tests/routing.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/match`, `remix/router` | 0 |
| [blood-s3.mjs](framework/parity/blood-s3.mjs) | [s3.py](tests/s3.py) | `remix/file-storage/s3` | 0 |
| [blood-schema.mjs](framework/parity/blood-schema.mjs) | [schema.py](tests/schema.py) | `remix/data-table/sqlite` | 0 |
| [blood-session-notices.mjs](framework/parity/blood-session-notices.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-session-replicas.mjs](framework/parity/blood-session-replicas.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/fs` | 0 |
| [blood-sessions.mjs](framework/parity/blood-sessions.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/auth`, `remix/middleware/csrf`, `remix/middleware/form-data`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-streams.mjs](framework/parity/blood-streams.mjs) | [streams.py](tests/streams.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-through.mjs](framework/parity/blood-through.mjs) | [through.py](tests/through.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-uploads-stream.mjs](framework/parity/blood-uploads-stream.mjs) | [upload_stream.py](tests/upload_stream.py) | `remix/file-storage/fs`, `remix/form-data-parser`, `remix/form-data-parser/future` | 0 |
| [blood-uploads.mjs](framework/parity/blood-uploads.mjs) | [uploads.py](tests/uploads.py) | `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/router` | 0 |
| [blood-views.mjs](framework/parity/blood-views.mjs) | [views.py](tests/views.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [packages.mjs](framework/parity/packages.mjs) | [packages.py](tests/packages.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [server.mjs](framework/parity/server.mjs) | [history_windows.py](tests/history_windows.py), [weather.py](tests/weather.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/middleware/render`, `remix/middleware/static`, `remix/node-fetch-server`, `remix/router`, `remix/routes` | 0 |

## Paths without a direct import (72)

- `@remix-run/ui/anchor`
- `@remix-run/ui/animation`
- `@remix-run/ui/form`
- `@remix-run/ui/package.json`
- `remix`
- `remix/assert`
- `remix/assets/types/hmr`
- `remix/bun-hmr`
- `remix/bun-hmr/runtime`
- `remix/bun-hmr/types`
- `remix/cli`
- `remix/component-hmr`
- `remix/component-hmr/assets`
- `remix/component-hmr/bun-hmr`
- `remix/component-hmr/node`
- `remix/component-hmr/runtime/browser`
- `remix/component-hmr/runtime/server`
- `remix/component/dev/refresh`
- `remix/component/jsx-dev-runtime`
- `remix/component/test`
- `remix/data-schema/checks`
- `remix/data-schema/coerce`
- `remix/data-schema/experimental`
- `remix/data-schema/experimental/form`
- `remix/data-schema/lazy`
- `remix/data-table/cli`
- `remix/data-table/migrations/node`
- `remix/data-table/sql-helpers`
- `remix/fetch-proxy`
- `remix/file-storage`
- `remix/file-storage/memory`
- `remix/fs`
- `remix/headers`
- `remix/headers/cache-control`
- `remix/headers/content-disposition`
- `remix/headers/content-range`
- `remix/headers/content-security-policy`
- `remix/headers/content-type`
- `remix/headers/cookie`
- `remix/headers/if-range`
- `remix/headers/range`
- `remix/headers/raw-headers`
- `remix/headers/set-cookie`
- `remix/html-template`
- `remix/lazy-file`
- `remix/middleware/async-context`
- `remix/middleware/cop`
- `remix/middleware/form-data/future`
- `remix/middleware/logger`
- `remix/mime`
- `remix/multipart-parser`
- `remix/multipart-parser/future`
- `remix/multipart-parser/node`
- `remix/multiple-import-maps-polyfill`
- `remix/node-fetch-server/test`
- `remix/node-hmr`
- `remix/node-hmr/runtime`
- `remix/node-hmr/types`
- `remix/node-tsx`
- `remix/node-tsx/load-module`
- `remix/package.json`
- `remix/response/compress`
- `remix/response/html`
- `remix/session`
- `remix/session-storage/cookie`
- `remix/session-storage/memcache`
- `remix/session-storage/redis`
- `remix/spa`
- `remix/tar-parser`
- `remix/terminal`
- `remix/test`
- `remix/test/cli`

## Rebuild the index

From the repository root, install the locked development dependencies and run [blood-imports.mjs](framework/parity/blood-imports.mjs) with Python 3.12 or later and Node 24.3 or later available. The script reads sources without executing the tests. Replace `--check` with `--write` to refresh this file after review.

```sh
npm ci --prefix framework/parity
node --test framework/parity/blood-imports.test.mjs
node framework/parity/blood-imports.mjs --check
```
