# Plasma ’88 — In Blood

The landing page plays the 30-second Plasma intro in real time. The chrome lettering, neon palettes, flying windows and **Copper Spill** score are back. The new title reads **Plasma — In Blood**. Red drops follow the beat, and the cards introduce the Cirrus weather tutorial.

## Play the intro

Use [Blood 0.0.19](../README.md#get-started) with `wasm-ld` on your path. On macOS, `brew install lld` supplies the linker. Start in the checkout root.

```sh
blood run showcase.main -- build
blood run showcase.main -- serve
```

Open the printed address. By default it’s [127.0.0.1 on port 8055](http://127.0.0.1:8055/). Choose **Play demo**. Sound starts off. Open-plan offices have suffered enough.

- Select **Sound** or press `m` in the player to toggle the music.
- Use the play button or space bar to pause and resume. Drag the timeline to seek. Press Escape to leave the player.
- The home screen has a separate motion control and three palettes. A reduced-motion preference pauses the background on arrival.
- **Get started** opens the illustrated tutorial. The check-in desk below the intro is an interactive browser example. Its guest list resets on reload.

Playback needs WebAssembly SIMD, a worker and offscreen canvas support. Use HTTP so the browser can load the worker and renderer. The weather app and the CLI work without a WebAssembly linker.

## Run beside Cirrus

Start [Cirrus](../README.md#get-started) on its default port. In a second terminal at the checkout root, run

```sh
CIRRUS_PORT=8055 blood run showcase.main -- build
PORT=8053 blood run showcase.main -- serve
```

The site now listens on [port 8053](http://127.0.0.1:8053/). `CIRRUS_PORT` sets the **Cirrus** links at build time. They preserve the hostname you used to open the site. Omit it and rebuild to hide the links when there is no companion server. `PORT` sets the site’s own listening port at launch.

For a phone review on a trusted network, start both servers with `HOST=0.0.0.0` and open the computer’s LAN address on port `8053`. Plasma and Blood are pre-alpha. Keep the journal disposable. Everyone who can reach it can change the notes.

## How it works

The [site host](host/main.blood) builds the [reader](../tutorial/reader/main.blood) and compiles the [Blood renderer](effect/frame.blood) to `bin/effect.wasm`. It stages the site in `site/out/`, then serves only its listed assets through Plasma. Rebuild after changing the assets or guide.

The [worker](web/engine.js) combines the background with [the foreground animation](web/intro.js). The [player](web/page.js), typography, artwork and score are all local. See the [licences and credits](../NOTICES.md).

At startup the worker times a small sample of the background. If it consistently takes too long to draw, the worker reduces the background resolution for that session. It still draws the lettering, drops and flying windows at the player’s chosen size. Seeking back to a scene uses the same settings.

## Static hosting

For a standalone site, build with `CIRRUS_PORT` unset. Serve the contents of `site/out/` at the site root. The directory contains the player, its assets, the compiled renderer and the illustrated guide. Keep `notices.txt` and the bundled font licences in the upload. Use `application/wasm` for `.wasm` files. No application server or database is needed. The local companion links stay hidden.

Use a clean directory for deployments. The local Blood host serves only registered paths. A general static host may serve everything it finds in the upload.

## Check the site

With the [browser test dependencies](../CONTRIBUTING.md#integration-tests) installed, start at the repository root.

```sh
blood run showcase.main -- build
blood build showcase.main -o bin/showcase
python3 -B tests/landing.py
python3 -B tests/landing.py --static
```

The [browser test](../tests/landing.py) checks the staged assets, backdrop, drop positions, repeatable seeking, audio, focus, navigation and narrow screens in Chromium, Firefox and WebKit. It also exercises the fallback for slower devices. With `CIRRUS_PORT` unset at build time, `--static` checks that every file matches on a plain HTTP host and replays the browser tests there. The optional `--reference-wasm PATH` compares six scenes with a previous renderer that supports the original frame interface.
