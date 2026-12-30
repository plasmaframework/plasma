# Working on Plasma

This checkout contains the web framework and its CLI in Blood 0.0.26. Start with [the setup](README.md#get-started) and [the checks](CONTRIBUTING.md). To build an application, compile `bin/plasma` with `blood run plasmac.main -- bundle` and run `plasma new` in a separate working directory.

Choose the relevant skill for [new projects](.agents/skills/plasma-start/SKILL.md), [routes and forms](.agents/skills/plasma-routes/SKILL.md) or [HTTP, SQLite and S3](.agents/skills/plasma-data/SKILL.md). These files and the [app instructions](tutorial/AGENTS.md.in) ship in the CLI.

For framework changes, keep shared behaviour in `runtime/`, `client/`, `sqlite/` and `s3/`. The CLI and project templates live in `cli/` and `tutorial/`. Keep the input list in `cli/project.blood` current. Rebuild the CLI before running a generated app. Compare relevant behaviour with the pinned Remix 3.5.0 reference in `framework/parity/`. The reference packages are for tests only.

The website builds from `site/` and the tutorial reader. See [the site guide](site/README.md). Work with temporary databases and local test servers. Plasma is a developer alpha and Blood is pre-alpha.

## Keep the workspace clean

Reuse existing package, compiler and browser caches. Keep experiments, temporary databases and generated test projects in a dedicated temporary directory. After verification, stop your own processes and remove only disposable files and compiler workspaces you can trace to that run. Preserve sources, databases, release downloads and shared caches. Check disk usage and Git status before and after a batch.
