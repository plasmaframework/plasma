---
name: plasma-start
description: Set up a new Plasma web app in Blood, choose a starter or Cirrus lesson, run the local server, and verify the native build.
license: MIT
---

# Start a Plasma app

Check for `plasma.json` first. In an existing app, read its `entry`, `binary` and `lesson`, then inspect `workspace.blood` and the entry package. Keep existing code and Git changes.

## Obtain the CLI

Use `blood --version` and `plasma --help`. This edition targets Blood 0.0.22. A first build needs Git, a C toolchain and access to pinned packages. If Plasma is missing, build it in a separate checkout. Use an existing compatible checkout when available.

```sh
git clone https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
cd ..
```

The resulting `bin/plasma` carries its own starters and skills. Use its absolute path in later shells if needed.

## Choose the smallest starter that fits

- `plasma new hello` creates a Blood server with `/` and `/hello/:name`.
- Add `--client` for outbound HTTP, `--sqlite` for persistence or both. For example, `plasma new inventory --client --sqlite`.
- `plasma new harbour --stream` demonstrates streamed frames and a hydrated trip note.
- `plasma new library --albums` builds a SQLite editor with conflict checks.
- `plasma new parcel --uploads` inspects multipart submissions without saving them.
- `plasma new cirrus --weather` creates the finished example. Add `--lesson 1` to begin the tutorial. Advance one step at a time using `plasma lesson 2` and so on from the app root. Review any conflicting changes before continuing.

Choose a new directory. The generator refuses even an empty existing directory. For an older app, `plasma skills install` adds missing guidance without replacing local edits.

## Verify the first change

Enter the app directory, inspect `AGENTS.md` and run `blood pkg fetch` before `plasma test`. Fetch again at Cirrus lesson five when the lock gains SQLite. Make the requested change and cover a successful request and a failure. Run `plasma test` again, then `plasma build`. The binary is `bin/app` or `bin/weather`. Start it from the project root so assets resolve.

For interactive work use `plasma dev`, open `http://127.0.0.1:8055/` and refresh after edits. If the port is busy, choose another with `--port 8056`. A failed rebuild leaves the last working server up, so inspect the compiler output. Stop only servers you started for tests. Report the working URL, command results and remaining limitations.

Plasma and Blood are pre-alpha. Use disposable data. A local preview is not a production deployment.
