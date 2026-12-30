# Build Airspace in Blood

Turn a day of radio reports into a globe you can spin, search and fly around in a minute. Then put the controls on a second screen. Plasma serves the page, loads the observations, saves live snapshots in SQLite and synchronises the two browsers. The browser draws Earth and the aircraft.

> **Developer alpha.** This tutorial uses Plasma v0.1.0-alpha.6 with Blood 0.0.28. Do not use in production. Never use this educational visualisation for navigation or flight planning.

The archive works without an API key or an internet connection. Its 1,237,756 sampled positions come from [ADSB.lol](https://www.adsb.lol/docs/open-data/historical) contributors under the [Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/). Airport locations are from [OurAirports](https://ourairports.com/data/). NASA Earth Observatory supplied the Blue Marble and Black Marble imagery.

[Play the one-minute tour](https://plasmaweb.dev/globe/#tour) or start with the first lesson below. To skip to the finished project, use `plasma new sky --airspace` or [download the project ZIP](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/airspace-project.zip) and run `unzip airspace-project.zip -d sky`. Enter `sky`, then run `blood pkg fetch` and `plasma dev`.

![Airspace showing a flight crossing North America with a timeline of worldwide traffic](airspace/screens/world.jpg)

The website plays the archived day. The local app also has **Live**, **Recordings** and **Pair devices**. Keep the same CLI through the eight lessons. Before advancing, undo any experiments in files that the next lesson needs to change. The CLI stops if it detects an edit in one of those files.

## Serve a globe

Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), Git and a native C toolchain. On Apple silicon or Linux with glibc on ARM64 or x86_64, [download Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6). Verify the unsigned archive against `SHA256SUMS`, extract it and add its directory to `PATH`. Alternatively, build the CLI from source in a fresh directory.

```sh
git clone --branch v0.1.0-alpha.6 https://github.com/plasmaframework/plasma.git
cd plasma
blood pkg fetch
(cd tutorial && blood pkg fetch)
blood run plasmac.main -- bundle
export PATH="$PWD/bin:$PATH"
cd ..
```

Check that `plasma --version` prints `0.1.0-alpha.6` and `plasma --help` names your Blood version. Choose a new folder name. Keep the project outside the framework checkout. Run these commands in the same terminal.

```sh
plasma new sky --airspace --lesson 1
cd sky
blood pkg fetch
plasma dev
```

Open `http://127.0.0.1:8055/` and drag across the Pacific. The day and night maps should meet without a seam. Open **Map layers** and change **Lighting** to **Night lights**. Use the coordinate button to move to Europe. The bright patches come from a historical satellite composite.

Open `airspace/main.blood`. A `plasma.WorkerApp` gets the matched request. It sends its registered route name to `page`. Look in `airspace/server.blood` for the first two routes.

```blood
routes.add("GET", "/", "public/index.html")
routes.add("GET", "/tutorial", "public/tutorial.html")
```

The named keys come from a closed catalogue. Open `/public/earth.js`, then try `/airspace/main.blood`. Only the first is a public asset. The same boundary will keep both databases private.

The Earth and aircraft canvases share a projection. In `public/earth.js`, `view` rotates a position into the camera’s east, north and forward axes. A negative forward value puts a flight behind the planet. The WebGL shader performs the inverse operation to sample the maps. Add `?canvas` to the app URL to try the software renderer.

**Try an edit.** Change the longitude in `HOME` in `public/earth.js` to `135`. Save and press **Reset globe** after the page reloads. Put it back to follow the remaining examples. Open `/tutorial` at any stage for this guide.

## Load the world in parallel

Stop the server with Ctrl+C before each new lesson. From the project root, advance one step.

```sh
plasma lesson 2
plasma test
plasma dev
```

Open `/api/world`. The day manifest, airport index and inferred links are independent files. In `airspace/world.blood` the `Sources` layer maps three known keys to files, bounds each read and checks its JSON shape. The following batch belongs to `world`.

```blood
let jobs = [
    plasma.Load { key: "day", ttl_ms: 60_000, timeout_ms: 2000 },
    plasma.Load { key: "airports", ttl_ms: 60_000, timeout_ms: 2000 },
    plasma.Load { key: "links", ttl_ms: 60_000, timeout_ms: 2000 },
]
let rows = cache.load_all(jobs, cancelled, 3)
```

The last argument allows three concurrent jobs. Results stay in the order you requested them. The deadline includes time spent queued. A positive TTL lets concurrent visitors share a successful read for up to a minute. Failed reads can retry immediately. Keep viewer-specific data out of a shared cache.

**Read the responses.** Match `rows[0]` to the day, `rows[1]` to the airport index and `rows[2]` to the links. Each job returns a result. The `part` helper converts just the unavailable entries to JSON `null`. The page can draw tracks while the missing map layer waits for a retry.

On the globe, toggle **Major airports** and **Airport links** separately. The blue arcs are a sample of airport pairs inferred from low reports on the same aircraft over the day. They can cross gaps in radio coverage. Their height is a drawing choice.

**Break one source.** Stop the server, move `data/links.json` to `data/links.saved` and restart. The airport index still works. The response has `"links":null`. Restore the filename and reload. See `airspace/world_tests.blood` for the malformed and cancelled cases.

## Connect the live fleet

This step adds the HTTP client and SQLite. Fetch the new packages before starting.

```sh
plasma lesson 3
blood pkg fetch
plasma test
plasma dev
```

Choose **Live**. The browser asks your server for `/api/live`. The first eligible request makes one HTTPS query for 19 airliner types around the world. The response is a timestamped snapshot. Between refreshes the markers stay at the reported positions.

Follow the request through `airspace/feed.blood`. A shared in-flight request serves concurrent readers. A SQLite transaction reserves the next refresh before the network call. Failed requests still consume the window. A response asking us to wait longer can extend it. Keep one persistent `AIRSPACE_FEED_DB` across restarts.

The [keyless service](https://www.adsb.lol/docs/open-data/api) permits 500 requests per IP per day at the time of writing. Airspace waits at least four minutes between attempts. Other software behind the same address shares that allowance. Coverage depends on volunteer receivers and the aircraft filter.

The server sets its own limits too. Find these lines in `refresh`.

```blood
let request = plasma.client.Request.get(FLEET_URL)
request.timeout_ms = 15_000
request.max_response_bytes = FLEET_MAX_BYTES
```

When SQLite commits a new snapshot, the server sends a short `fleet` event with its timestamp. Open the browser’s Network panel and inspect `/api/events`. Another tab can recognise a newer timestamp and read the cached response. Opening a recording never spends the live allowance.

In `airspace/feed_positions.blood`, look for the new position records. They include a callsign, model, latitude, longitude, barometric altitude in feet, ground speed in knots, ground track and report age. Registrations and raw transponder IDs are omitted. Callsigns can repeat.

**Try a failure.** Restart with `AIRSPACE_OFFLINE=1 plasma dev` and select **Live**. You should see that live updates are disabled. The airport layer is still available. Stop and restart normally when you want network access again.

## Animate flight paths

Add the twelve compressed replay parts. This step and the next can run entirely offline.

```sh
plasma lesson 4
plasma dev
```

Set the playback speed to **60×**. One second now moves the replay forward by a minute. Select **Day in 60s** to make a single trip around Earth in one minute. Pause halfway through and drag the timeline to see the night side move.

![A one-minute replay above South-East Asia with two screens paired](airspace/screens/tour.jpg)

The screenshot shows the finished app. The shared-view indicator arrives in lesson seven. Open the app with `/#tour` to start the orbit directly. With reduced motion enabled, press Play when you are ready.

The archive covers 25 December 2026 in UTC. Each part holds the full paths of flights first observed in a two-hour interval. With `/#tour` the browser loads the midnight interval and the Earth images first. Once they are ready, the camera starts in Europe while the remaining parts load in the background. The same flight keeps its original link when it crosses into the next interval.

Open `public/replay.js` and find `loadReplay`. Up to three downloads run together. A tour uses `public/parts.js` in a worker, with a fallback in the page if workers are unavailable. The server sends `application/gzip` without an extra content encoding. `DecompressionStream` inflates each part once. The decoder checks the interval, record count and sample count before adding the tracks to five-minute bins.

Look inside `restoreRows` in `public/parts.js`. A flight cruising at a steady altitude has many identical readings. Saving the change from each reading to the next turns those repeats into zeros. Grouping the altitude changes together gives gzip a long run of zeros to compress. The reader restores every observation once, so dragging the clock still jumps straight to the relevant part of a flight. The full format is in `data/README.md`.

Open `position` in that module. It uses binary search to find the observations either side of the clock. The following calculation takes the short way across the international date line.

```js
const wrap = x => ((x + 180) % 360 + 360) % 360 - 180
const longitude = (a, b, t) => wrap(a + t * wrap(b - a))
console.log(longitude(179, -179, 0.5))
```

Run the snippet in the browser console. The midpoint is −180°, on the international date line. The same principle applies to a turn across north. The archive splits long gaps and never extrapolates a position beyond a segment. The same callsign can appear on several of the 98,082 segments.

**Draw the last hour.** Choose Europe, turn on **Light trails** under **Map layers** and set the clock to 14:30 UTC. Try the L key on a desktop. In `public/exposure.js`, each segment is split at five-minute boundaries. The renderer keeps the current window and the previous twelve. It clips to the exact clock and fades older lines. The long arcs show the inferred links between airports over the entire day.

![One hour of observed tracks over Europe in the focus view](airspace/screens/trails.jpg)

**Test a partial download.** With the development server stopped, move `data/tracks-1.gz` outside the app. Restart, disable the browser cache in developer tools and open `/#tour`. The private tour waits at 02:00 UTC. Restore the file and choose **Retry**. Playback continues from that time and keeps the parts that succeeded. A paired screen waits for complete coverage while the shared clock continues. See `data/README.md` for the binary format and source archive.

## Explore a flight

Add search, selection and following.

```sh
plasma lesson 5
plasma dev
```

Press `/` or tap the magnifier. Enter `UAL2441`. This replay segment starts near Boston around 12:40 UTC and ends near San Francisco around 18:54 UTC. Choose **Replay this flight** or **Follow flight**. On a phone, tap the flight heading to expand the altitude profile.

![Following UAL2441 across the United States with its sampled altitude profile](airspace/screens/details.jpg)

**Watch the instruments.** Pause at 14:30 UTC. The replay shows 28,000 feet and approximately 420 knots. Scrub to 01:00 UTC. The selected segment has yet to begin. Choose **Jump to flight** to move the clock back into its observed range.

The orange line is the observed track so far. The dashed line is the remainder of the recorded segment. The nearest-airport hints are based on location and altitude. They can be wrong. A dash means there was no suitable nearby endpoint.

Look at `public/planes.js`. The markers use `view.project` and `view.bearing` so a northbound aircraft still points north after the globe rotates. One larger jet per occupied screen cell keeps busy corridors legible. Smaller positions remain selectable.

Try `LHR`, a city name, or `A320`. A clock symbol means a match is outside the current time. Choosing it jumps to that part of the day. Dragging the globe releases the camera from a followed aircraft. The layer menu also lets you filter by altitude.

**Share a moment.** Choose the link icon on a replay flight. On a phone, expand the flight first. The link opens the same segment and pauses the clock. If the clock is outside its observations, the link uses the closer endpoint. Each visitor can explore independently.

**Try two legs with one callsign.** Open [UAL2112 near Houston and Denver](/#flight/2026-12-25/UAL2112.127/52200000), then [the later segment near Denver and Palm Springs](/#flight/2026-12-25/UAL2112.11532/70400000). Move the clock past the end of the first segment. Its airport labels stay put. The address carries the date, callsign, segment number and milliseconds since midnight UTC. From the offline guide, open the running app and search for `UAL2112`.

**Check the distinction.** In **Live**, choose a flight. You see one reported position, without an invented destination or future path. Switch back to **Replay** for historical tracks.

## Record and replay

Expose the saved snapshots without polling the upstream service.

```sh
plasma lesson 6
plasma dev
```

Select **Live**. After a successful refresh choose **Recordings**. Open the newest entry. Check the captured UTC time, then return to **Live**. Only live reads can start another upstream request.

The default file is `airspace-feed.sqlite` in the working directory. `airspace/feed_store.blood` stores up to twelve distinct snapshots. Saving a snapshot and pruning older ones happen in one transaction. The four-minute refresh window survives restarts. Use a dedicated path outside the public directories.

In `airspace/feed_store.blood`, the write binds three values. Keeping the capture time as the primary key gives each recording a stable address.

```blood
let _ = db.execute("INSERT INTO flight_recordings(as_of,amount,aircraft) VALUES(?,?,?)",
    [.Int(frame.time), .Int(frame.count), .Text(frame.body.clone())])?
```

The caller uses `db.transaction_immediate()`. If the insert or the removal of old rows fails, the previous list remains intact. A separate reservation protects the upstream quota even after that rollback.

Open `/api/recordings`. The list contains an ID, timestamp and count per recording. Append an ID to `/api/recordings/` for that snapshot’s JSON. Try `/api/recordings/000`. It should return 404. The handler checks the ID and binds the lookup value.

**Test without a feed.** After saving a snapshot, stop and restart with `AIRSPACE_OFFLINE=1 plasma dev`. Open **Recordings** from the Live panel. The saved entry remains readable. If no live request has succeeded yet, the list explains how to capture one. Recordings are local views and opening one leaves a shared room.

## Share the controls

Use two tabs first. Then try a phone and a desktop on the same trusted Wi-Fi.

```sh
plasma lesson 7
plasma test
HOST=0.0.0.0 PORT=8055 plasma dev
```

Binding to all interfaces makes the service reachable on the network. Use only a trusted network. Airspace has one shared view per server and no account system. Anyone who can reach the server can change that view. The QR code carries a link and grants no special access.

Open the machine’s LAN address on the desktop, for example `http://192.168.1.20:8055/` with your own address substituted. Choose **Pair devices**, then **Share my view**. Scan the QR code on the phone and select **Join current view**. If you use a loopback address the QR code works only on that same computer.

![Airspace on a phone with the flight controls and UTC timeline](airspace/screens/mobile.jpg)

The QR image is generated locally. `public/pair.js` reads `/api/room`, estimates the difference between device and server clocks and sends deliberate changes through `createActions`. Each command has the last known revision. Airspace applies it immediately on the sending screen and reconciles against the server reply.

In `airspace/room.blood` the server checks the origin, control header and form. The revision check and write share a SQLite transaction. A stale update gets HTTP 409 with the winning state. The room keeps the latest 64 revisions in `airspace-room.sqlite`. Set `AIRSPACE_DB` to choose a different dedicated file.

After a commit, `plasma.Events.publish` sends the new snapshot on the `airspace` channel. The browser listens to `/api/events`. It can resume from its last event ID or fetch a current snapshot when the server no longer has that cursor. Each device advances the clock locally between changes.

**Trace one pause.** In `public/pair.js` the store queues a conditional write. The playback key allows a newer command to replace an unsent one.

```js
if (store) return store.submit(read(),{key:'playback'})
```

In `airspace/room.blood` the server sends the authoritative state only on success.

```blood
if reply.status == 200 {
    let _ = plasma.Events.publish("airspace", "playback", reply.body_text())
}
```

Inspect the POST and the event in developer tools. Both include the same new revision. They can arrive in either order. Try setting one browser offline and pausing there. Once the request fails, its controls return to the most recent confirmed state. Reconnect to catch up. Lighting, layers and saved recordings stay local to each screen.

**Try it.** Pause from the phone, select a different flight on the desktop and scrub from the phone. Start **Day in 60s** and watch the other screen move. Reopen one browser and join again. Leave the shared view to explore independently. Stop the LAN server when you finish.

## Build the standalone app

The last step adds application-level checks and switches the build to an embedded release executable.

```sh
plasma lesson 8
plasma test
plasma build
```

The CLI stages a private copy of the Blood packages and embeds each listed asset, including the offline guide, fonts, Earth imagery and track data. It does not package local recordings or room history. `plasma dev` continues to read your editable files.

Try starting with only the binary in a fresh writable directory.

```sh
demo=$(mktemp -d)
cp bin/airspace "$demo/"
(cd "$demo" && AIRSPACE_OFFLINE=1 PORT=8056 ./airspace)
```

Open `http://127.0.0.1:8056/`. Try the replay, search and `/tutorial`. No Node, Bun, Blood installation, remote map tiles or CDN is required on the destination machine. Use the same operating system and architecture you built for. The executable creates its own two SQLite files in the new working directory.

**Make it yours.** Add a new region in `public/hud.js` or change the route colours in `public/planes.js`. Verify it with `plasma dev`, then rebuild. If you redistribute the executable, include the project’s `licenses/` directory. Preserve the credits and open data terms when sharing a modified example. The licence, format and complete derived data are accessible from **About Airspace**.
