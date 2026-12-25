# Working on Plasma

This checkout contains the web framework and its CLI in Blood 0.0.22. Start with [the setup](README.md#get-started) and [the checks](CONTRIBUTING.md). To build an application, compile `bin/plasma` with `blood run plasmac.main -- bundle` and run `plasma new` in a separate working directory.

Choose the relevant skill for [new projects](.agents/skills/plasma-start/SKILL.md), [routes and forms](.agents/skills/plasma-routes/SKILL.md) or [HTTP and SQLite](.agents/skills/plasma-data/SKILL.md). These files and the [app instructions](tutorial/AGENTS.md.in) ship in the CLI.

For framework changes, keep shared behaviour in `runtime/`, `client/` and `sqlite/`. The CLI and project templates live in `cli/` and `tutorial/`. Keep the input list in `cli/project.blood` current. Rebuild the CLI before running a generated app. Compare relevant behaviour with the pinned Remix 3.5.0 reference in `framework/parity/`. The reference packages are for tests only.

The website builds from `site/` and the tutorial reader. See [the site guide](site/README.md). Work with temporary databases and local test servers. Plasma is a developer alpha and Blood is pre-alpha.
