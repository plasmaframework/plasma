# Working on this Plasma app

Read `plasma.json` for the entry point, binary name and lesson. The app lives in `app/` or `cirrus/`. Inspect its `package.blood` and `workspace.blood` for available packages. Keep app logic in the entry package. Use the Plasma APIs supplied with this project.

## Start here

- [Set up, test and run](.agents/skills/plasma-start/SKILL.md) covers the Blood 0.0.19 toolchain, starters and the development server.
- [Routes and forms](.agents/skills/plasma-routes/SKILL.md) shows how to add a handler, validate input and test a request in memory.
- [HTTP and SQLite](.agents/skills/plasma-data/SKILL.md) covers optional packages and isolated data tests.

Read the skill that fits the change. If automatic discovery is unavailable, open its Markdown file directly.

Run `plasma test` from this directory. Implement one working change, test a success and a failure, then run `plasma test` and `plasma build`. Check the affected URL with `plasma dev` on `http://127.0.0.1:8055/`. Save and refresh to see edits. A failed compile leaves the previous server running.

Use Blood on the server and native HTML forms where possible. Keep links reloadable, escape dynamic HTML and bind SQL values. Use disposable test data. Plasma and Blood are early pre-alpha and unsuitable for production.
