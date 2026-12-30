# Blood fixture imports

The 331 fixtures import **131 distinct public paths**. The installed manifests for `remix@3.5.0` and `@remix-run/ui@0.16.0` declare 131 paths, including types and both package manifests.

This is a source index. An import cannot establish that a test ran or that Plasma matches its behaviour. See [the comparison notes](PARITY.md) for the checks and their limits.

## Direct references

Each row links a fixture named by a Python test to its static imports and literal dynamic imports. Computed imports are counted separately. The index skips re-exports, transitive dependencies, file reads, browser aliases and code embedded in strings.

The browser checks pass explicit UI scenario filenames to [blood-ui-scenarios.mjs](framework/parity/blood-ui-scenarios.mjs). It extracts the named functions without running the Node test suites.

| Fixture | Test | Public imports | Computed imports |
| --- | --- | --- | ---: |
| [actions.mjs](framework/parity/actions.mjs) | [actions.py](tests/actions.py) | `remix/data-schema`, `remix/data-schema/form-data`, `remix/middleware/form-data`, `remix/response/redirect`, `remix/router`, `remix/routes` | 0 |
| [archive_example.mjs](framework/parity/archive_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [assert-types.test.mjs](framework/parity/assert-types.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assert` | 0 |
| [assert.test.mjs](framework/parity/assert.test.mjs) | [browser_replay.py](tests/browser_replay.py) | `remix/assert` | 0 |
| [asset-barrels.mjs](framework/parity/asset-barrels.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-bursts.test.mjs](framework/parity/asset-bursts.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-cold.mjs](framework/parity/asset-cold.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-commonjs.mjs](framework/parity/asset-commonjs.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-files-api.test.mjs](framework/parity/asset-files-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-files-installed.test.mjs](framework/parity/asset-files-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-host-installed.test.mjs](framework/parity/asset-host-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-importer-live.mjs](framework/parity/asset-importer-live.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-importer.mjs](framework/parity/asset-importer.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-loaders.mjs](framework/parity/asset-loaders.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets`, `remix/component-hmr/assets` | 2 |
| [asset-mixed-helpers.mjs](framework/parity/asset-mixed-helpers.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 1 |
| [asset-options-api.test.mjs](framework/parity/asset-options-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-paths.mjs](framework/parity/asset-paths.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-reexports-browser.mjs](framework/parity/asset-reexports-browser.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-source-watch.mjs](framework/parity/asset-source-watch.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-suffixes.mjs](framework/parity/asset-suffixes.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-targets.mjs](framework/parity/asset-targets.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-tsconfig.mjs](framework/parity/asset-tsconfig.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-updates.mjs](framework/parity/asset-updates.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets` | 0 |
| [asset-watch-installed.test.mjs](framework/parity/asset-watch-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset-watch.mjs](framework/parity/asset-watch.mjs) | [module_packages.py](tests/module_packages.py) | `remix/assets`, `remix/node-hmr` | 0 |
| [asset-workspace-installed.test.mjs](framework/parity/asset-workspace-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [asset_example.mjs](framework/parity/asset_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [auth-middleware-api.test.mjs](framework/parity/auth-middleware-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/cookie`, `remix/middleware/auth`, `remix/middleware/session`, `remix/router`, `remix/session`, `remix/session-storage/cookie` | 0 |
| [auth-package-api.test.mjs](framework/parity/auth-package-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/auth`, `remix/router`, `remix/session` | 0 |
| [blood-actions-live.mjs](framework/parity/blood-actions-live.mjs) | [actions_live.py](tests/actions_live.py) | `remix/middleware/form-data`, `remix/response/redirect`, `remix/router` | 0 |
| [blood-actions.mjs](framework/parity/blood-actions.mjs) | [chains.py](tests/chains.py) | `remix/form-data-parser`, `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/response/redirect`, `remix/router`, `remix/routes` | 0 |
| [blood-anchor.mjs](framework/parity/blood-anchor.mjs) | [anchor.py](tests/anchor.py) | `@remix-run/ui/anchor` | 0 |
| [blood-animation.mjs](framework/parity/blood-animation.mjs) | [animation.py](tests/animation.py) | `@remix-run/ui/animation`, `remix/component`, `remix/component/test` | 1 |
| [blood-applications.mjs](framework/parity/blood-applications.mjs) | [browser_replay.py](tests/browser_replay.py) | `remix/assert`, `remix/component`, `remix/component-hmr/runtime/browser`, `remix/component-hmr/runtime/server`, `remix/component/dev/refresh`, `remix/multiple-import-maps-polyfill`, `remix/spa` | 1 |
| [blood-asset-importer.mjs](framework/parity/blood-asset-importer.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-asset-limits.mjs](framework/parity/blood-asset-limits.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-asset-maps.mjs](framework/parity/blood-asset-maps.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-asset-oracles.mjs](framework/parity/blood-asset-oracles.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-auth-providers.mjs](framework/parity/blood-auth-providers.mjs) | [auth_providers.py](tests/auth_providers.py) | `remix/auth`, `remix/middleware/auth`, `remix/router`, `remix/session` | 0 |
| [blood-auth.mjs](framework/parity/blood-auth.mjs) | [auth.py](tests/auth.py) | `remix/auth`, `remix/cookie`, `remix/middleware/auth`, `remix/middleware/cors`, `remix/middleware/csp`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-browser.mjs](framework/parity/blood-browser.mjs) | [browser_modules.py](tests/browser_modules.py) | `remix/component`, `remix/component/dev/refresh`, `remix/component/jsx-dev-runtime`, `remix/component/jsx-runtime`, `remix/component/test` | 1 |
| [blood-choices.mjs](framework/parity/blood-choices.mjs) | [choices.py](tests/choices.py) | `@remix-run/ui/autocomplete`, `@remix-run/ui/combobox`, `@remix-run/ui/select` | 0 |
| [blood-cli-project.mjs](framework/parity/blood-cli-project.mjs) | [inspect_project.py](tests/inspect_project.py) | `remix/cli` | 0 |
| [blood-completion.mjs](framework/parity/blood-completion.mjs) | [completion.py](tests/completion.py) | `remix/cli` | 0 |
| [blood-components.mjs](framework/parity/blood-components.mjs) | [components.py](tests/components.py), [map_navigation.py](tests/map_navigation.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-composite.mjs](framework/parity/blood-composite.mjs) | [composite.py](tests/composite.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-compression.mjs](framework/parity/blood-compression.mjs) | [http_compression.py](tests/http_compression.py) | `remix/middleware/compression`, `remix/response/compress` | 0 |
| [blood-conditions.mjs](framework/parity/blood-conditions.mjs) | [conditions.py](tests/conditions.py) | `remix/headers/if-match`, `remix/headers/if-none-match` | 0 |
| [blood-control-components.mjs](framework/parity/blood-control-components.mjs) | [control_components.py](tests/control_components.py) | `@remix-run/ui/accordion`, `@remix-run/ui/button`, `@remix-run/ui/tabs`, `@remix-run/ui/toggle`, `remix/component`, `remix/component/server` | 0 |
| [blood-controllers-guide.mjs](framework/parity/blood-controllers-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-controls.mjs](framework/parity/blood-controls.mjs) | [controls.py](tests/controls.py) | `@remix-run/ui/accordion`, `@remix-run/ui/button`, `@remix-run/ui/tabs`, `@remix-run/ui/toggle` | 0 |
| [blood-cookies.mjs](framework/parity/blood-cookies.mjs) | [cookies.py](tests/cookies.py) | `remix/cookie`, `remix/middleware/session`, `remix/session`, `remix/session-storage/cookie` | 0 |
| [blood-counts.mjs](framework/parity/blood-counts.mjs) | [counts.py](tests/counts.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-create-many.mjs](framework/parity/blood-create-many.mjs) | [create_many.py](tests/create_many.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-csrf.mjs](framework/parity/blood-csrf.mjs) | [csrf.py](tests/csrf.py) | `remix/middleware/csrf`, `remix/router`, `remix/session` | 0 |
| [blood-data-guide.mjs](framework/parity/blood-data-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-development-entry.mjs](framework/parity/blood-development-entry.mjs) | [module_packages.py](tests/module_packages.py) | `remix/bun-hmr/runtime`, `remix/component-hmr/node`, `remix/component/server`, `remix/file-storage`, `remix/file-storage/memory`, `remix/node-hmr/runtime`, `remix/node-tsx`, `remix/node-tsx/load-module`, `remix/test/cli` | 0 |
| [blood-dialogs.mjs](framework/parity/blood-dialogs.mjs) | [dialogs.py](tests/dialogs.py) | `@remix-run/ui/dialog` | 0 |
| [blood-directory-files.mjs](framework/parity/blood-directory-files.mjs) | [directory_files.py](tests/directory_files.py) | `remix/file-storage/fs`, `remix/fs`, `remix/lazy-file` | 0 |
| [blood-documents.mjs](framework/parity/blood-documents.mjs) | [documents.py](tests/documents.py) | `remix/html-template`, `remix/response/html`, `remix/response/redirect` | 0 |
| [blood-draft-journal.mjs](framework/parity/blood-draft-journal.mjs) | [draft_store.py](tests/draft_store.py) | — | 1 |
| [blood-drafts.mjs](framework/parity/blood-drafts.mjs) | [drafts.py](tests/drafts.py) | — | 1 |
| [blood-editor.mjs](framework/parity/blood-editor.mjs) | [components.py](tests/components.py) | — | 0 |
| [blood-errors-guide.mjs](framework/parity/blood-errors-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-expressions.mjs](framework/parity/blood-expressions.mjs) | [expressions.py](tests/expressions.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-external-auth.mjs](framework/parity/blood-external-auth.mjs) | [external_auth.py](tests/external_auth.py) | `remix/auth`, `remix/router`, `remix/session` | 0 |
| [blood-fetch-workflows.mjs](framework/parity/blood-fetch-workflows.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-field-sets.mjs](framework/parity/blood-field-sets.mjs) | [field_sets.py](tests/field_sets.py) | `remix/headers` | 0 |
| [blood-files-guide.mjs](framework/parity/blood-files-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-files.mjs](framework/parity/blood-files.mjs) | [files.py](tests/files.py) | `remix/middleware/compression`, `remix/middleware/static`, `remix/response/file`, `remix/router` | 0 |
| [blood-filtered-writes.mjs](framework/parity/blood-filtered-writes.mjs) | [filtered_writes.py](tests/filtered_writes.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-find-many.mjs](framework/parity/blood-find-many.mjs) | [find_many.py](tests/find_many.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-firefox-upload.mjs](framework/parity/blood-firefox-upload.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-form-actions.mjs](framework/parity/blood-form-actions.mjs) | [named_actions.py](tests/named_actions.py) | `remix/data-schema`, `remix/data-schema/form-data`, `remix/middleware/form-data`, `remix/response/redirect`, `remix/router`, `remix/routes` | 0 |
| [blood-forms-guide.mjs](framework/parity/blood-forms-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-frame-components.mjs](framework/parity/blood-frame-components.mjs) | [frames.py](tests/frames.py) | — | 0 |
| [blood-frames-guide.mjs](framework/parity/blood-frames-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 1 |
| [blood-frames.mjs](framework/parity/blood-frames.mjs) | [frames.py](tests/frames.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-guide.mjs](framework/parity/blood-guide.mjs) | [animation.py](tests/animation.py) | — | 0 |
| [blood-header-objects.mjs](framework/parity/blood-header-objects.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers` | 0 |
| [blood-headers.mjs](framework/parity/blood-headers.mjs) | [headers.py](tests/headers.py) | `remix/headers/content-range`, `remix/headers/if-range`, `remix/headers/range`, `remix/headers/raw-headers` | 0 |
| [blood-hot-graph.mjs](framework/parity/blood-hot-graph.mjs) | [hot_graph.py](tests/hot_graph.py) | `remix/assets` | 0 |
| [blood-hot-suspension.mjs](framework/parity/blood-hot-suspension.mjs) | [hot_graph.py](tests/hot_graph.py) | — | 0 |
| [blood-hot.mjs](framework/parity/blood-hot.mjs) | [hot.py](tests/hot.py) | — | 0 |
| [blood-installed-cli-starter.mjs](framework/parity/blood-installed-cli-starter.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-installed-cli.mjs](framework/parity/blood-installed-cli.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-installed-compilers.mjs](framework/parity/blood-installed-compilers.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-installed-tables.mjs](framework/parity/blood-installed-tables.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-interactivity-guide.mjs](framework/parity/blood-interactivity-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-json-actions.mjs](framework/parity/blood-json-actions.mjs) | [json_actions.py](tests/json_actions.py) | `remix/middleware/form-data`, `remix/router` | 0 |
| [blood-key-writes.mjs](framework/parity/blood-key-writes.mjs) | [key_writes.py](tests/key_writes.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-lazy-files.mjs](framework/parity/blood-lazy-files.mjs) | [lazy_files.py](tests/lazy_files.py) | `remix/file-storage/memory`, `remix/fs`, `remix/lazy-file` | 0 |
| [blood-listbox.mjs](framework/parity/blood-listbox.mjs) | [listbox.py](tests/listbox.py) | `@remix-run/ui/listbox` | 0 |
| [blood-logger.mjs](framework/parity/blood-logger.mjs) | [logger.py](tests/logger.py) | `remix/middleware/logger`, `remix/router` | 0 |
| [blood-logical-filters.mjs](framework/parity/blood-logical-filters.mjs) | [logical_filters.py](tests/logical_filters.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-lookup.mjs](framework/parity/blood-lookup.mjs) | [lookup.py](tests/lookup.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-menu-components.mjs](framework/parity/blood-menu-components.mjs) | [menu_components.py](tests/menu_components.py) | `@remix-run/ui/menu`, `remix/component`, `remix/component/server` | 0 |
| [blood-menus.mjs](framework/parity/blood-menus.mjs) | [menus.py](tests/menus.py) | `@remix-run/ui/menu`, `@remix-run/ui/popover` | 0 |
| [blood-metadata.mjs](framework/parity/blood-metadata.mjs) | [metadata.py](tests/metadata.py) | `remix/headers/cache-control`, `remix/headers/content-disposition`, `remix/headers/content-security-policy`, `remix/headers/content-type`, `remix/headers/cookie`, `remix/headers/if-match`, `remix/headers/if-none-match`, `remix/headers/set-cookie`, `remix/headers/vary` | 0 |
| [blood-migrations.mjs](framework/parity/blood-migrations.mjs) | [migrations.py](tests/migrations.py) | `remix/data-table/migrations`, `remix/data-table/sqlite` | 0 |
| [blood-mime.mjs](framework/parity/blood-mime.mjs) | [mime.py](tests/mime.py) | `remix/mime` | 0 |
| [blood-module-contracts.mjs](framework/parity/blood-module-contracts.mjs) | [module_packages.py](tests/module_packages.py) | `@remix-run/ui/package.json`, `remix`, `remix/assets/types/hmr`, `remix/bun-hmr/types`, `remix/node-hmr/types`, `remix/package.json` | 9 |
| [blood-module-links.mjs](framework/parity/blood-module-links.mjs) | [browser_modules.py](tests/browser_modules.py) | — | 0 |
| [blood-mounts.mjs](framework/parity/blood-mounts.mjs) | [mounts.py](tests/mounts.py) | `remix/route-pattern/href`, `remix/route-pattern/match`, `remix/router`, `remix/routes` | 0 |
| [blood-mysql.mjs](framework/parity/blood-mysql.mjs) | [mysql.py](tests/mysql.py) | `remix/data-table`, `remix/data-table/migrations`, `remix/data-table/mysql` | 0 |
| [blood-notice-components.mjs](framework/parity/blood-notice-components.mjs) | [notice_components.py](tests/notice_components.py) | `@remix-run/ui/popover`, `@remix-run/ui/toast`, `@remix-run/ui/tooltip`, `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-notices.mjs](framework/parity/blood-notices.mjs) | [notices.py](tests/notices.py) | `@remix-run/ui/toast`, `@remix-run/ui/tooltip` | 0 |
| [blood-origins.mjs](framework/parity/blood-origins.mjs) | [origins.py](tests/origins.py) | `remix/middleware/cop`, `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/router` | 0 |
| [blood-outbound.mjs](framework/parity/blood-outbound.mjs) | [outbound.py](tests/outbound.py) | `remix/node-fetch-server`, `remix/router`, `remix/routes` | 0 |
| [blood-parts.mjs](framework/parity/blood-parts.mjs) | [parts.py](tests/parts.py), [upload_choices.py](tests/upload_choices.py) | — | 0 |
| [blood-pattern-join.mjs](framework/parity/blood-pattern-join.mjs) | [pattern_join.py](tests/pattern_join.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/join`, `remix/route-pattern/match`, `remix/route-pattern/specificity`, `remix/router` | 0 |
| [blood-picker-components.mjs](framework/parity/blood-picker-components.mjs) | [picker_components.py](tests/picker_components.py) | `@remix-run/ui/autocomplete`, `@remix-run/ui/combobox`, `@remix-run/ui/listbox`, `@remix-run/ui/select`, `remix/component`, `remix/component/server` | 0 |
| [blood-policies.mjs](framework/parity/blood-policies.mjs) | [policies.py](tests/policies.py) | `remix/headers/content-security-policy`, `remix/middleware/cors`, `remix/middleware/csp`, `remix/router` | 0 |
| [blood-pools.mjs](framework/parity/blood-pools.mjs) | [database_pools.py](tests/database_pools.py) | `remix/data-table/migrations`, `remix/data-table/mysql`, `remix/data-table/postgres` | 0 |
| [blood-postgres.mjs](framework/parity/blood-postgres.mjs) | [postgres.py](tests/postgres.py) | `remix/data-table`, `remix/data-table/migrations`, `remix/data-table/postgres` | 0 |
| [blood-predicates.mjs](framework/parity/blood-predicates.mjs) | [predicates.py](tests/predicates.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sqlite` | 0 |
| [blood-preferences.mjs](framework/parity/blood-preferences.mjs) | [preferences.py](tests/preferences.py) | `remix/headers/accept`, `remix/headers/accept-encoding`, `remix/headers/accept-language`, `remix/headers/vary` | 0 |
| [blood-production-guide.mjs](framework/parity/blood-production-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-projection.mjs](framework/parity/blood-projection.mjs) | [projection.py](tests/projection.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-public-json.mjs](framework/parity/blood-public-json.mjs) | [public_json.py](tests/public_json.py) | `remix/middleware/compression` | 0 |
| [blood-query-client.mjs](framework/parity/blood-query-client.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-query.mjs](framework/parity/blood-query.mjs) | [routing.py](tests/routing.py) | `remix/router` | 0 |
| [blood-records.mjs](framework/parity/blood-records.mjs) | [records.py](tests/records.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-related-nested.mjs](framework/parity/blood-related-nested.mjs) | [nested.py](tests/nested.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-relations.mjs](framework/parity/blood-relations.mjs) | [relations.py](tests/relations.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-render.mjs](framework/parity/blood-render.mjs) | [render.py](tests/render.py) | — | 0 |
| [blood-rendering-guide.mjs](framework/parity/blood-rendering-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-request-guide.mjs](framework/parity/blood-request-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-request-scope.mjs](framework/parity/blood-request-scope.mjs) | [request_scope.py](tests/request_scope.py) | `remix/middleware/async-context`, `remix/router` | 0 |
| [blood-route-resources.mjs](framework/parity/blood-route-resources.mjs) | [mounts.py](tests/mounts.py), [resources.py](tests/resources.py) | `remix/router`, `remix/routes` | 0 |
| [blood-routing.mjs](framework/parity/blood-routing.mjs) | [routing.py](tests/routing.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/match`, `remix/router` | 0 |
| [blood-s3-order.mjs](framework/parity/blood-s3-order.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-s3.mjs](framework/parity/blood-s3.mjs) | [s3.py](tests/s3.py) | `remix/file-storage/s3` | 0 |
| [blood-schema.mjs](framework/parity/blood-schema.mjs) | [schema.py](tests/schema.py) | `remix/data-table/sqlite` | 0 |
| [blood-security-guide.mjs](framework/parity/blood-security-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 1 |
| [blood-server-conversion.mjs](framework/parity/blood-server-conversion.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-server-render.mjs](framework/parity/blood-server-render.mjs) | [server_render.py](tests/server_render.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-session-notices.mjs](framework/parity/blood-session-notices.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-session-replicas.mjs](framework/parity/blood-session-replicas.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/csrf`, `remix/middleware/session`, `remix/router`, `remix/session-storage/fs` | 0 |
| [blood-sessions.mjs](framework/parity/blood-sessions.mjs) | [sessions.py](tests/sessions.py) | `remix/cookie`, `remix/middleware/auth`, `remix/middleware/csrf`, `remix/middleware/form-data`, `remix/middleware/session`, `remix/router`, `remix/session-storage/memory` | 0 |
| [blood-stage.mjs](framework/parity/blood-stage.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [blood-start-guide.mjs](framework/parity/blood-start-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-stream-compression.mjs](framework/parity/blood-stream-compression.mjs) | [stream_compression.py](tests/stream_compression.py) | `remix/middleware/compression`, `remix/response/compress` | 0 |
| [blood-streams.mjs](framework/parity/blood-streams.mjs) | [streams.py](tests/streams.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-surface-components.mjs](framework/parity/blood-surface-components.mjs) | [surface_components.py](tests/surface_components.py) | `@remix-run/ui/dialog`, `@remix-run/ui/popover`, `remix/component`, `remix/component/server` | 0 |
| [blood-tar.mjs](framework/parity/blood-tar.mjs) | [tar_files.py](tests/tar_files.py) | `remix/tar-parser` | 0 |
| [blood-terminal.mjs](framework/parity/blood-terminal.mjs) | [terminal.py](tests/terminal.py) | `remix/terminal` | 0 |
| [blood-testing-guide.mjs](framework/parity/blood-testing-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-through.mjs](framework/parity/blood-through.mjs) | [through.py](tests/through.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [blood-tooling-guide.mjs](framework/parity/blood-tooling-guide.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [blood-ui-scenarios.mjs](framework/parity/blood-ui-scenarios.mjs) | [component_pages.py](tests/component_pages.py) | — | 0 |
| [blood-uploads-stream.mjs](framework/parity/blood-uploads-stream.mjs) | [upload_stream.py](tests/upload_stream.py) | `remix/file-storage/fs`, `remix/form-data-parser`, `remix/form-data-parser/future` | 0 |
| [blood-uploads.mjs](framework/parity/blood-uploads.mjs) | [uploads.py](tests/uploads.py) | `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/router` | 0 |
| [blood-url-matches.mjs](framework/parity/blood-url-matches.mjs) | [url_matches.py](tests/url_matches.py) | `remix/route-pattern`, `remix/route-pattern/match`, `remix/route-pattern/specificity` | 0 |
| [blood-url-patterns.mjs](framework/parity/blood-url-patterns.mjs) | [url_patterns.py](tests/url_patterns.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/join` | 0 |
| [blood-validation.mjs](framework/parity/blood-validation.mjs) | [validation_ui.py](tests/validation_ui.py) | `@remix-run/ui/form`, `remix/component`, `remix/component/jsx-runtime`, `remix/component/server`, `remix/data-schema`, `remix/data-schema/checks`, `remix/data-schema/coerce`, `remix/data-schema/experimental`, `remix/data-schema/experimental/form`, `remix/data-schema/form-data`, `remix/data-schema/lazy` | 0 |
| [blood-value-sessions.mjs](framework/parity/blood-value-sessions.mjs) | [session_caches.py](tests/session_caches.py), [value_sessions.py](tests/value_sessions.py) | `remix/session`, `remix/session-storage/cookie`, `remix/session-storage/fs`, `remix/session-storage/memcache`, `remix/session-storage/memory`, `remix/session-storage/redis` | 0 |
| [blood-views.mjs](framework/parity/blood-views.mjs) | [views.py](tests/views.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [blood-weighted.mjs](framework/parity/blood-weighted.mjs) | [weighted.py](tests/weighted.py) | `remix/headers/accept`, `remix/headers/accept-encoding`, `remix/headers/accept-language`, `remix/headers/if-range` | 0 |
| [blood-workflows.mjs](framework/parity/blood-workflows.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 1 |
| [bun-hmr-batches.mjs](framework/parity/bun-hmr-batches.mjs) | [module_packages.py](tests/module_packages.py) | `remix/bun-hmr` | 0 |
| [bun-hmr.mjs](framework/parity/bun-hmr.mjs) | [module_packages.py](tests/module_packages.py) | `remix/bun-hmr` | 1 |
| [bun-types.test.mjs](framework/parity/bun-types.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/bun-hmr` | 1 |
| [cli-comparison.mjs](framework/parity/cli-comparison.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [cli-config-api.test.mjs](framework/parity/cli-config-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/cli` | 0 |
| [cli-installed.test.mjs](framework/parity/cli-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 1 |
| [cli-interface.mjs](framework/parity/cli-interface.mjs) | [module_packages.py](tests/module_packages.py) | `remix/cli` | 0 |
| [clocks.mjs](framework/parity/clocks.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [clocks.test.mjs](framework/parity/clocks.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/test` | 0 |
| [compiler.mjs](framework/parity/compiler.mjs) | [browser_replay.py](tests/browser_replay.py), [module_packages.py](tests/module_packages.py) | — | 2 |
| [component-hmr-edges.test.mjs](framework/parity/component-hmr-edges.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component-hmr` | 1 |
| [component-prefetch.test.mjs](framework/parity/component-prefetch.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [coverage-browser.mjs](framework/parity/coverage-browser.mjs) | [module_packages.py](tests/module_packages.py) | — | 1 |
| [coverage-maps.mjs](framework/parity/coverage-maps.mjs) | [module_packages.py](tests/module_packages.py) | — | 1 |
| [date-inputs.mjs](framework/parity/date-inputs.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [declaration-surface.test.mjs](framework/parity/declaration-surface.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [evaluation.test.mjs](framework/parity/evaluation.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component-hmr` | 1 |
| [fetch-host-reference.mjs](framework/parity/fetch-host-reference.mjs) | [guide_workflows.py](tests/guide_workflows.py) | `remix/component/jsx-runtime`, `remix/middleware/form-data`, `remix/middleware/method-override`, `remix/middleware/render`, `remix/router`, `remix/routes` | 0 |
| [fetch-middleware-api.test.mjs](framework/parity/fetch-middleware-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/middleware/async-context`, `remix/middleware/compression`, `remix/middleware/method-override`, `remix/mime`, `remix/router` | 0 |
| [file-boundaries.mjs](framework/parity/file-boundaries.mjs) | [module_packages.py](tests/module_packages.py) | `remix/lazy-file`, `remix/response/file` | 0 |
| [file-storage-fs-api.test.mjs](framework/parity/file-storage-fs-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/file-storage/fs` | 0 |
| [file-storage-package.test.mjs](framework/parity/file-storage-package.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [form-data-package-api.test.mjs](framework/parity/form-data-package-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/form-data-parser`, `remix/form-data-parser/future`, `remix/middleware/form-data`, `remix/middleware/form-data/future`, `remix/middleware/method-override`, `remix/multipart-parser`, `remix/router` | 0 |
| [gateway-installed.test.mjs](framework/parity/gateway-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [gateway_example.mjs](framework/parity/gateway_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [guide-controller-scopes.test.mjs](framework/parity/guide-controller-scopes.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | — | 0 |
| [guide-frame-failures.test.mjs](framework/parity/guide-frame-failures.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [header-boundaries.mjs](framework/parity/header-boundaries.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers`, `remix/headers/raw-headers`, `remix/headers/set-cookie` | 0 |
| [header-fields-api.test.mjs](framework/parity/header-fields-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers/cache-control`, `remix/headers/content-disposition`, `remix/headers/content-security-policy`, `remix/headers/content-type`, `remix/headers/cookie`, `remix/headers/set-cookie` | 0 |
| [header-validators-api.test.mjs](framework/parity/header-validators-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers/content-range`, `remix/headers/if-match`, `remix/headers/if-none-match`, `remix/headers/if-range`, `remix/headers/range` | 0 |
| [header-weighted-api.test.mjs](framework/parity/header-weighted-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers/accept`, `remix/headers/accept-encoding`, `remix/headers/accept-language`, `remix/headers/vary` | 1 |
| [headers-installed.test.mjs](framework/parity/headers-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [headers_example.mjs](framework/parity/headers_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [hmr-arguments.mjs](framework/parity/hmr-arguments.mjs) | [module_packages.py](tests/module_packages.py) | — | 2 |
| [hmr-batches.test.mjs](framework/parity/hmr-batches.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-hmr` | 0 |
| [hmr-conditional.test.mjs](framework/parity/hmr-conditional.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-hmr` | 0 |
| [hmr-defaults.test.mjs](framework/parity/hmr-defaults.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 2 |
| [hmr-edges.mjs](framework/parity/hmr-edges.mjs) | [module_packages.py](tests/module_packages.py) | — | 3 |
| [hmr-reference.mjs](framework/parity/hmr-reference.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-hmr` | 0 |
| [hmr-rename.test.mjs](framework/parity/hmr-rename.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [hmr-signals.mjs](framework/parity/hmr-signals.mjs) | [module_packages.py](tests/module_packages.py) | — | 2 |
| [hmr-watcher.test.mjs](framework/parity/hmr-watcher.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [host-render.test.mjs](framework/parity/host-render.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [host-types.test.mjs](framework/parity/host-types.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [hot-fixture.mjs](framework/parity/hot-fixture.mjs) | [browser_replay.py](tests/browser_replay.py) | `remix/component-hmr`, `remix/component-hmr/assets` | 0 |
| [hot-types.test.mjs](framework/parity/hot-types.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [hot.test.mjs](framework/parity/hot.test.mjs) | [browser_replay.py](tests/browser_replay.py), [module_packages.py](tests/module_packages.py) | `remix/component-hmr`, `remix/component-hmr/runtime/server` | 1 |
| [html-responses-api.test.mjs](framework/parity/html-responses-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/html-template`, `remix/response/html`, `remix/response/redirect` | 0 |
| [hydration-pages.mjs](framework/parity/hydration-pages.mjs) | [browser_replay.py](tests/browser_replay.py) | — | 3 |
| [large-routes.mjs](framework/parity/large-routes.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/match` | 0 |
| [lazy-file-api.test.mjs](framework/parity/lazy-file-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/lazy-file` | 0 |
| [loader.test.mjs](framework/parity/loader.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [mime-api.test.mjs](framework/parity/mime-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/mime` | 0 |
| [mixin-contract.test.mjs](framework/parity/mixin-contract.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [mixin-moves.test.mjs](framework/parity/mixin-moves.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [mixin-recovery.test.mjs](framework/parity/mixin-recovery.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [mixin-tasks.test.mjs](framework/parity/mixin-tasks.test.mjs) | [guide_workflows.py](tests/guide_workflows.py) | — | 0 |
| [multipart-package-api.test.mjs](framework/parity/multipart-package-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/multipart-parser`, `remix/multipart-parser/future`, `remix/multipart-parser/node` | 0 |
| [node-fetch-server.boundaries.test.mjs](framework/parity/node-fetch-server.boundaries.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-fetch-server` | 0 |
| [node-fetch-server.callbacks.test.mjs](framework/parity/node-fetch-server.callbacks.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [node-fetch-server.dispatch.test.mjs](framework/parity/node-fetch-server.dispatch.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-fetch-server` | 0 |
| [node-fetch-server.test.mjs](framework/parity/node-fetch-server.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/node-fetch-server`, `remix/node-fetch-server/test` | 0 |
| [node-hmr-lifecycle.test.mjs](framework/parity/node-hmr-lifecycle.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-hmr` | 0 |
| [npm-command.mjs](framework/parity/npm-command.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [origin-api.test.mjs](framework/parity/origin-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/middleware/cop`, `remix/middleware/cors`, `remix/middleware/csrf`, `remix/router`, `remix/session` | 0 |
| [package-context.test.mjs](framework/parity/package-context.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-fs-api.test.mjs](framework/parity/package-fs-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/fs`, `remix/lazy-file` | 0 |
| [package-hmr.mjs](framework/parity/package-hmr.mjs) | [module_packages.py](tests/module_packages.py) | — | 1 |
| [package-pattern-depth.mjs](framework/parity/package-pattern-depth.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern/match` | 0 |
| [package-pattern.mjs](framework/parity/package-pattern.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/join`, `remix/route-pattern/match`, `remix/route-pattern/specificity` | 1 |
| [package-pattern.test.mjs](framework/parity/package-pattern.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-render-lifetime.test.mjs](framework/parity/package-render-lifetime.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-render-recheck.test.mjs](framework/parity/package-render-recheck.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-render.test.mjs](framework/parity/package-render.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-router-edges.test.mjs](framework/parity/package-router-edges.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/routes` | 0 |
| [package-router-lifetime.test.mjs](framework/parity/package-router-lifetime.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/routes` | 0 |
| [package-router-types.test.mjs](framework/parity/package-router-types.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [package-router.test.mjs](framework/parity/package-router.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern/match`, `remix/routes` | 1 |
| [package-runner.test.mjs](framework/parity/package-runner.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [packages.mjs](framework/parity/packages.mjs) | [packages.py](tests/packages.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [pattern_example.mjs](framework/parity/pattern_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [prop-components.mjs](framework/parity/prop-components.mjs) | [hydration_modes.py](tests/hydration_modes.py) | — | 0 |
| [prop-pages.mjs](framework/parity/prop-pages.mjs) | [browser_replay.py](tests/browser_replay.py), [hydration_modes.py](tests/hydration_modes.py) | — | 3 |
| [proxy.mjs](framework/parity/proxy.mjs) | [proxy.py](tests/proxy.py) | `remix/fetch-proxy` | 0 |
| [render-boundaries.mjs](framework/parity/render-boundaries.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/middleware/csp`, `remix/middleware/render`, `remix/router` | 0 |
| [render-handoff.mjs](framework/parity/render-handoff.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/middleware/render`, `remix/router` | 0 |
| [render-recheck.mjs](framework/parity/render-recheck.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | — | 0 |
| [render.mjs](framework/parity/render.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/middleware/csp`, `remix/middleware/render`, `remix/router` | 0 |
| [render_example.mjs](framework/parity/render_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [reporter-output.test.mjs](framework/parity/reporter-output.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/test` | 0 |
| [response-compress-api.test.mjs](framework/parity/response-compress-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/middleware/compression`, `remix/response/compress` | 0 |
| [response-file-api.test.mjs](framework/parity/response-file-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/response/file` | 0 |
| [route-href-api.test.mjs](framework/parity/route-href-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/join` | 0 |
| [route-match-api.test.mjs](framework/parity/route-match-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/match` | 0 |
| [route-pattern-api.test.mjs](framework/parity/route-pattern-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/join` | 0 |
| [route-public.test.mjs](framework/parity/route-public.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 1 |
| [route-query.mjs](framework/parity/route-query.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern/href`, `remix/route-pattern/match` | 0 |
| [router-method-work.mjs](framework/parity/router-method-work.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/router` | 0 |
| [router-method-work.test.mjs](framework/parity/router-method-work.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern/match` | 0 |
| [router-segments.test.mjs](framework/parity/router-segments.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern/match` | 0 |
| [router_example.mjs](framework/parity/router_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [routes-api.test.mjs](framework/parity/routes-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/router`, `remix/routes` | 0 |
| [routes-installed.test.mjs](framework/parity/routes-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [runner-cancel.test.mjs](framework/parity/runner-cancel.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [runner-project.test.mjs](framework/parity/runner-project.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [s3-package-api.test.mjs](framework/parity/s3-package-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/file-storage/s3` | 0 |
| [s3_example.mjs](framework/parity/s3_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [schema_example.mjs](framework/parity/schema_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-components.mjs](framework/parity/server-components.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-components.test.mjs](framework/parity/server-components.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-fairness.test.mjs](framework/parity/server-fairness.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [server-handles.test.mjs](framework/parity/server-handles.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-lifecycle.test.mjs](framework/parity/server-lifecycle.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [server-mixins.mjs](framework/parity/server-mixins.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-mixins.test.mjs](framework/parity/server-mixins.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server-readiness.test.mjs](framework/parity/server-readiness.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [server-stream-review.test.mjs](framework/parity/server-stream-review.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [server-stream.test.mjs](framework/parity/server-stream.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/component/server` | 0 |
| [server-types.test.mjs](framework/parity/server-types.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [server.mjs](framework/parity/server.mjs) | [history_windows.py](tests/history_windows.py), [weather.py](tests/weather.py) | `remix/component`, `remix/component/jsx-runtime`, `remix/middleware/render`, `remix/middleware/static`, `remix/node-fetch-server`, `remix/router`, `remix/routes` | 0 |
| [session-cache-api.test.mjs](framework/parity/session-cache-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/session-storage/memcache`, `remix/session-storage/redis` | 0 |
| [session-cookie-api.test.mjs](framework/parity/session-cookie-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/cookie`, `remix/middleware/session`, `remix/router`, `remix/session`, `remix/session-storage/cookie`, `remix/session-storage/fs`, `remix/session-storage/memory` | 0 |
| [session-files.test.mjs](framework/parity/session-files.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/session`, `remix/session-storage/fs` | 0 |
| [session-installed.test.mjs](framework/parity/session-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [session-package-api.test.mjs](framework/parity/session-package-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/session`, `remix/session-storage/memory` | 0 |
| [session-storage-fs-api.test.mjs](framework/parity/session-storage-fs-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/session`, `remix/session-storage/fs` | 0 |
| [session_example.mjs](framework/parity/session_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [signed_session_example.mjs](framework/parity/signed_session_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [spa-installed.test.mjs](framework/parity/spa-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [static-boundaries.mjs](framework/parity/static-boundaries.mjs) | [module_packages.py](tests/module_packages.py) | `remix/middleware/static` | 0 |
| [static-proxy-api.test.mjs](framework/parity/static-proxy-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/fetch-proxy`, `remix/middleware/static` | 0 |
| [storage-installed.test.mjs](framework/parity/storage-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [super.mjs](framework/parity/super.mjs) | [module_packages.py](tests/module_packages.py) | `remix/headers`, `remix/headers/set-cookie` | 0 |
| [supervisor.test.mjs](framework/parity/supervisor.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/node-hmr` | 1 |
| [table-cli-api.test.mjs](framework/parity/table-cli-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table/cli` | 0 |
| [table-db-api.test.mjs](framework/parity/table-db-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table` | 0 |
| [table-driver-api.test.mjs](framework/parity/table-driver-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table`, `remix/data-table/mysql`, `remix/data-table/postgres`, `remix/data-table/sqlite` | 0 |
| [table-driver-sqlite.test.mjs](framework/parity/table-driver-sqlite.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table`, `remix/data-table/sqlite` | 0 |
| [table-helpers-api.test.mjs](framework/parity/table-helpers-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table`, `remix/data-table/operators`, `remix/data-table/sql-helpers` | 0 |
| [table-installed.test.mjs](framework/parity/table-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [table-metadata-package.test.mjs](framework/parity/table-metadata-package.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table` | 1 |
| [table-migrations-api.test.mjs](framework/parity/table-migrations-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table/migrations`, `remix/data-table/migrations/node` | 0 |
| [table-migrations-runner.test.mjs](framework/parity/table-migrations-runner.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/data-table/migrations`, `remix/data-table/sqlite` | 1 |
| [table_example.mjs](framework/parity/table_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [tar-package-api.test.mjs](framework/parity/tar-package-api.test.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | `remix/tar-parser` | 0 |
| [terminal-api.test.mjs](framework/parity/terminal-api.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/middleware/logger`, `remix/router`, `remix/terminal` | 0 |
| [test-cli.test.mjs](framework/parity/test-cli.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-context-types.test.mjs](framework/parity/test-context-types.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-context.test.mjs](framework/parity/test-context.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/test` | 1 |
| [test-jsx.test.mjs](framework/parity/test-jsx.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-mocks.mjs](framework/parity/test-mocks.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-mocks.test.mjs](framework/parity/test-mocks.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/test` | 0 |
| [test-options.test.mjs](framework/parity/test-options.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-recovery.test.mjs](framework/parity/test-recovery.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/test` | 0 |
| [test-runner.mjs](framework/parity/test-runner.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [test-runner.test.mjs](framework/parity/test-runner.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [transform.test.mjs](framework/parity/transform.test.mjs) | [module_packages.py](tests/module_packages.py) | `remix/component-hmr`, `remix/component-hmr/assets`, `remix/component-hmr/bun-hmr` | 1 |
| [ui-autocomplete.test.mjs](framework/parity/ui-autocomplete.test.mjs) | [picker_components.py](tests/picker_components.py) | — | 0 |
| [ui-combobox.test.mjs](framework/parity/ui-combobox.test.mjs) | [picker_components.py](tests/picker_components.py) | — | 0 |
| [ui-dialog.test.mjs](framework/parity/ui-dialog.test.mjs) | [surface_components.py](tests/surface_components.py) | — | 0 |
| [ui-fixture.mjs](framework/parity/ui-fixture.mjs) | [guide_workflows.py](tests/guide_workflows.py), [module_packages.py](tests/module_packages.py) | — | 0 |
| [ui-listbox.test.mjs](framework/parity/ui-listbox.test.mjs) | [picker_components.py](tests/picker_components.py) | — | 0 |
| [ui-manifest.test.mjs](framework/parity/ui-manifest.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 8 |
| [ui-popover.test.mjs](framework/parity/ui-popover.test.mjs) | [surface_components.py](tests/surface_components.py) | — | 0 |
| [ui-select.test.mjs](framework/parity/ui-select.test.mjs) | [picker_components.py](tests/picker_components.py) | — | 0 |
| [ui-suggestion-hydration.test.mjs](framework/parity/ui-suggestion-hydration.test.mjs) | [picker_components.py](tests/picker_components.py) | — | 0 |
| [ui-toast.test.mjs](framework/parity/ui-toast.test.mjs) | [notice_components.py](tests/notice_components.py) | — | 0 |
| [upload_example.mjs](framework/parity/upload_example.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [uploads-installed.test.mjs](framework/parity/uploads-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |
| [urls.mjs](framework/parity/urls.mjs) | [module_packages.py](tests/module_packages.py) | `remix/route-pattern`, `remix/route-pattern/href`, `remix/route-pattern/match` | 0 |
| [validation-installed.test.mjs](framework/parity/validation-installed.test.mjs) | [module_packages.py](tests/module_packages.py) | — | 0 |

## Paths without a direct import (0)


## Rebuild the index

From the repository root, install the locked development dependencies and run [blood-imports.mjs](framework/parity/blood-imports.mjs) with Python 3.12 or later and Node 24.3 or later available. The script reads sources without executing the tests. Replace `--check` with `--write` to refresh this file after review.

```sh
npm ci --prefix framework/parity
node --test framework/parity/blood-imports.test.mjs
node framework/parity/blood-imports.mjs --check
```
