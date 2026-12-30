# Harbour

Before the first build, run `blood pkg fetch` in this directory to verify the locked packages.

Use `plasma dev` and open the printed address. These are sample ferries, times and wharves for a local demonstration. Do not use them to plan travel. Plasma is a developer alpha and Blood is pre-alpha. Do not use in production.

1. Watch the route and form arrive first. The boarding section reveals the wharf, then the access information. The timetable loads independently.
2. Reverse the route while it loads. On browsers with the Navigation API the board changes in place. Try Back and Forward. Each visit has its own frames, so a late result cannot change the new board.
3. Disable scripting and follow **View full board**. The same handler uses blocking frames to put all the content in the first response. The native form still works.
4. Download the CSV. The server sends the header and each row separately as the socket accepts more data.
5. Type a trip note and reverse the route. The destination changes while your draft stays in the same input. The note lives only in this document and disappears on a full reload.
6. Choose a number of adults under **Sample fare**. Only the total changes. Try another group size and press Back. The prices are fictional.

With `plasma dev` running, change the label in `public/board.js` or a colour in `public/board.css`. Your draft should survive either edit. A successful Blood rebuild reloads the document and clears the draft.

To change how requests select a board or download, edit `sailings` in `app/main.blood`. The `Harbour` layer delegates requests to that function and supplies the stream and frame callbacks.

Run `plasma test` to exercise both directions in memory. Run `plasma build` and then `./bin/app` from this directory to serve the standalone app. Keep `public/board.css` and `public/board.js` alongside the build. Set `PORT` to change the default port of 8055.

## Adapt the example

Change the sample data in `crossing`. Keep the allowlist in `sailings` and escape dynamic HTML with `plasma.escape_html`. A frame source is a public label passed to your handler. Plasma never opens that URL.

Use a classic script at the end of the shell to load `req.frame_script()`. The script applies finished templates as they arrive. If a lookup fails, its link stays available. The example uses two producer workers alongside the request pool. It needs a Blood worker limit of at least three.

In `app/main.blood`, `board` queues the timetable and wharf together. The wharf handler uses `frame_tree` to add its own deferred access information. `pause` simulates each lookup and checks for cancellation between waits. In full mode `blocking_tree` renders the same boarding section before sending the page.

Keep the script outside `data-plasma-view="board"`. The route form opts in with `data-plasma-nav`. Reversing the route updates the board and page title. The full-board links and CSV download use the browser’s normal behaviour.

The fare form adds `data-plasma-target="fare"`. The same handler checks `req.frame_target()` to send a fragment for `page.named("fare", …)` or a complete board on a direct visit. Both representations set `Vary` so caches can tell them apart. In the browser console, try `await plasmaFrames.get('fare').reload()`.

The frame script loads `public/board.js`. Its `TripNote` export reads the existing input and returns a function that updates the label. Keep the component key stable to retain the note. Change it to start a fresh draft.
