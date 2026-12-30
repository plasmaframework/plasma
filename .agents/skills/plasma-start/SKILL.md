---
name: plasma-start
description: Set up a new Plasma web app in Blood, choose a starter or tutorial lesson, run the local server, and verify the native build.
license: MIT
---

# Start a Plasma app

Check for `plasma.json` first. In an existing app, read its `entry`, `binary` and `lesson`, then inspect `workspace.blood` and the entry package. Keep existing code and Git changes.

## Obtain the CLI

Compare `blood --version` with `plasma version --blood`. This CLI requires Blood 0.0.28. A first build needs Git, a C toolchain and access to pinned packages. Check that `plasma --version` prints `0.1.0-alpha.6`. To build the CLI, start from the Plasma source root.

```sh
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
cd ..
```

The resulting `bin/plasma` carries its own starters and skills. Use its absolute path in later shells if needed.

## Choose the smallest starter that fits

- `plasma new hello` creates a Blood server with `/` and `/hello/:name`.
- Choose any combination of `--client` for outbound HTTP, `--sqlite` for persistence and `--s3` for object storage. For example, `plasma new inventory --client --sqlite`.
- `plasma new harbour --stream` streams a board and updates a named fare frame. Check the trip note survives a fare change and test the form without JavaScript.
- `plasma new library --albums` builds a SQLite editor with conflict checks.
- `plasma new parcel --uploads` inspects small multipart submissions in memory. Its `/store` page demonstrates larger streamed uploads and private filesystem storage.
- `plasma new folio --workspace` creates a shared page and database editor with SQLite, autosave and live updates. The tutorial at `/tutorial` extends the app by hand. Use disposable data on a trusted network. Set `FOLIO_DB` to a fresh SQLite path for tests. Use `FOLIO_EMPTY=1` to skip the sample pages.
- `plasma new sky --airspace` creates the global flight explorer. Add `--lesson 1` to start the eight lessons. The complete app has a one-minute tour at `/#tour`, a guide at `/tutorial` and one shared playback room. Use `AIRSPACE_OFFLINE=1` for local tests and dedicated SQLite files.
- `plasma new cirrus --weather` creates the finished example. Add `--lesson 1` to begin the tutorial. Advance one step at a time using `plasma lesson 2` and so on from the app root. Review any conflicting changes before continuing.

Choose a new directory. The generator refuses even an empty existing directory. For an older app, `plasma skills install` adds missing guidance without replacing local edits.

## Verify the first change

Enter the app directory, inspect `AGENTS.md` and run `blood pkg fetch` before `plasma test`. Fetch again at Airspace lesson three or Cirrus lesson five for SQLite. Make the requested change and cover a successful request and a failure. Run `plasma test` again, then `plasma build`. Read `plasma.json` for the binary name. Start it from the project root so assets resolve. Airspace lesson eight embeds its registered assets for standalone use.

For interactive work use `plasma dev`, open `http://127.0.0.1:8055/` and refresh after edits. If the port is busy, choose another with `--port 8056`. A failed rebuild leaves the last working server up, so inspect the compiler output. Stop only servers you started for tests. Report the working URL, command results and remaining limitations.

Plasma is a developer alpha and Blood is pre-alpha. Use disposable data. A local preview is not a production deployment.
