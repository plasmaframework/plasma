# Build Folio in Blood

The design studio is launching a new website. Before the team sends out the link, they need to check every page on a phone, get approval for the copy and test the contact form. How do you know what’s left when two people are ticking things off?

Start with Folio, a shared notebook built with Plasma. Add a launch checklist to its template picker, write a Blood route that counts tasks in SQLite and put the result in the editor. By the end you’ll have a working project board and a progress report you can check against a particular saved version.

[Try the studio in your browser](https://plasmaweb.dev/studio/). This preview keeps your edits in browser storage. Use disposable sample data. For shared editing, SQLite and the code changes below, run the native app.

![Folio showing Tide Studio’s home page with four projects grouped by status](folio/screens/studio.jpg)

> **Developer alpha.** Use [Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6) and [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28). Blood is pre-alpha. Its ownership checker has known gaps and its cryptography and TLS are unaudited. Do not use in production. By default, anyone who reaches the server can read and edit the whole workspace. Use disposable data on a trusted network.

## Start the studio

You’ll extend the native Folio starter with a launch checklist and a progress report. Keep it on a trusted network with sample data. These lessons use the default shared workspace. For member accounts and permissions, see the [private workspace guide](https://github.com/plasmaframework/plasma/blob/v0.1.0-alpha.6/tutorial/workspace/README.md#private-workspace-on-the-native-server).

Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), Git and a native C toolchain. On Apple silicon or Linux with glibc on ARM64 or x86_64, download the matching CLI from [Plasma v0.1.0-alpha.6](https://github.com/plasmaframework/plasma/releases/tag/v0.1.0-alpha.6). Check the unsigned archive against `SHA256SUMS`, extract it and add the directory containing `plasma` to your `PATH`. The [installation guide](https://plasmaweb.dev/start/) also covers building from source.

Check that `plasma --version` prints `0.1.0-alpha.6` and `plasma --help` names your Blood version. In a directory outside the framework checkout, choose a folder name that doesn’t exist yet.

```sh
plasma new folio --workspace
cd folio
blood pkg fetch
plasma dev
```

You can also download [the finished starter](https://github.com/plasmaframework/plasma/releases/download/v0.1.0-alpha.6/folio-project.zip) and replace the first command with `unzip folio-project.zip -d folio`. Both paths give you the complete workspace. You’ll add the checklist and report yourself, in the same project throughout these eight lessons. Keep your edits under version control.

Open the printed address, usually `http://127.0.0.1:8055/`. Open `/tutorial` in another tab to keep this guide beside the editor. The first start loads the sample studio from `data/seed.json` into `folio.sqlite`. Later starts use the same saved workspace. Keep the database outside `public/`.

On **Studio home**, switch **Projects** from **Table** to **Board**. Open **Drift website** and look at its address, `/p/drift`. A card is a page. Its ID stays the same when someone renames the project. Visit `/api/pages/drift` in a second tab. You’ll see the saved page in `state`, alongside its `revision`. Leave the sample pages unchanged for now.

## Design a template

Open `public/model.js`. At the end of the file, after the `templates` array, add this template.

```js
templates.push({
  name: 'Launch checklist',
  description: 'Check a website before it goes live.',
  icon: 'rocket',
  make: () => page({
    title: 'Drift launch',
    icon: 'rocket',
    cover: 'dusk',
    blocks: [
      block('callout', 'Send the launch link once all three checks pass.', { tone: 'blue' }),
      block('h2', 'Before we send'),
      block('todo', 'Read every page on a phone'),
      block('todo', 'Get approval for the copy'),
      block('todo', 'Test the contact form'),
      block('h2', 'Handover notes'),
      block(),
    ],
  }),
})
```

Save, refresh the studio and choose **Templates → Launch checklist**. Tick the first task. Wait for **Saved**, refresh the page and check that the tick is still there. Keep this page open.

![The new Drift launch template with the first of three tasks complete](folio/screens/checklist.jpg)

Each call to `make` creates fresh blocks. The `block` function gives each one an ID, a type and a list of text runs. Even two tasks with the same words have different IDs. This lets Folio recognise a block when someone reorders the list.

Take a look at `app/model.blood`. Each `Block` has a `checked` field. A folded toggle uses that field too. Counting every true value would give the wrong answer.

## Count the tasks

Stop the development server with Ctrl+C. Create `app/progress.blood` and give it the following contents.

```blood
namespace app

@derive(std.Json, Copy)
struct Progress { revision: u64, done: u64, total: u64 }

fn count_tasks(revision: u64, blocks: Vec<Block>) -> Progress {
    let result = Progress { revision, done: 0, total: 0 }
    for block in blocks {
        if block.type != "todo" { continue }
        result.total += 1
        if block.checked { result.done += 1 }
    }
    result
}
```

This function can run without a database. It counts every task on one page, including indented tasks. Child pages and linked records have their own blocks. The revision tells a reader which copy you counted.

Create `app/progress_tests.blood` with these tests. Give the toggle and one task the same checked state. Only the task should count.

```blood
namespace app

priv fn example_block(id: str, kind: str, checked: bool) -> Block {
    Block {
        id: id.clone(), type: kind.clone(), depth: 0, checked,
        tone: "default", target: "", runs: [],
    }
}

test "only tasks contribute to progress" {
    let result = count_tasks(7, [
        example_block("a", "todo", true),
        example_block("b", "toggle", true),
        example_block("c", "todo", false),
    ])
    assert result.revision == 7
    assert result.done == 1 && result.total == 2
}

test "a page can have no tasks" {
    let result = count_tasks(8, [example_block("p", "paragraph", false)])
    assert result.done == 0 && result.total == 0
}
```

Run `plasma test` from the project root. To see which test protects the count, temporarily remove the line with `continue` and run the tests again. Restore the line and check that both tests pass.

## Serve a progress report

In `app/main.blood`, find `router()`. Register this route just after the line that names the single-page GET route `"read"`.

```blood
    r.add("GET", "/api/pages/:id/progress", "progress")
```

The existing `database_request` function checks the page ID and passes the request to `read_page`. Inside `read_page`, just above `if req.route == "read"`, add this branch.

```blood
    if req.route == "progress" { return progress_report(mut db, id) }
```

Append this function to `app/store.blood`. The existing `visible_pages` helper excludes pages in the trash and their descendants.

```blood
fn progress_report(mut db: plasma.sqlite.Database, id: str)
    -> Result<plasma.Response, str> needs { std.sys.Fs, std.sys.Clock } {
    let visible = visible_pages(mut db)?
    if !visible.contains(id) { return .Ok(plasma.error(404, "Page not found.")) }

    let .Some(record) = db.document(COLLECTION, id)? else {
        return .Err("Missing saved page")
    }
    let page = std.json.decode<Page>(record.body) catch {
        _ => return .Err("Invalid saved page")
    }
    if page_error(page).is_some() { return .Err("Invalid saved fields") }
    .Ok(plasma.json(count_tasks(record.revision, page.blocks)))
}
```

`db.document` returns the page body and revision together. Computing the count on a read means a task edit only needs the usual page save. There’s no separate counter to repair after an undo or a restore. The workspace serialises database access in one process. Looking up the visible pages costs a pass over its index, capped at 750 pages.

Restart with `plasma dev`. Open `/api/pages/home/progress`. A fresh **Studio home** has three tasks and one is complete. You should get the following JSON.

```json
{"revision":1,"done":1,"total":3}
```

Try `/api/pages/projects/progress` for a page with zero tasks and `/api/pages/absent/progress` for a 404. For **Drift launch**, copy the ID after `/p/` from the editor and substitute it for `home`. If you ticked one task, the count matches the home page but the revision will be higher.

## Link the report

Open `public/dialogs.js`. In the `more` function, add this menu item on its own line immediately above the one for **Version history**. Keep the trailing comma.

```js
    item('chart-column', 'Task progress', () => showProgress(app, id)),
```

Append the function below to the same file. The module already imports the controls, request helper and element builder. The `dialog` helper gives you a heading, a close button and Escape to dismiss.

```js
async function showProgress(app, id) {
  const session = app.session
  if (!session || id !== app.id || !await app.flush() || session !== app.session) return
  const { revision, done, total } = await request(pagePath(id) + '/progress')
  if (session !== app.session) return
  if (revision !== app.revision || session.status !== 'saved') {
    return toast('The page changed. Open Task progress again.')
  }

  const { body } = dialog('Task progress', { cls: 'compact' })
  const label = total ? `${done} of ${total} tasks complete` : 'No tasks on this page'
  body.append(el('p', 'muted', `${nameOf(app.state)} · Version ${revision}`))
  body.append(el('strong', '', label))
  if (total) {
    body.append(el('progress', {
      class: 'task-progress', 'aria-label': label, value: done, max: total,
    }))
  }
}
```

Append this rule to `public/style.css`. The accent follows the workspace theme.

```css
.task-progress {
  display: block;
  width: 100%;
  margin-top: 10px;
  accent-color: var(--brand);
}
```

Refresh **Drift launch** and open **Page options → Task progress**. The report should say **1 of 3 tasks complete**. On **Projects**, check that it says **No tasks on this page**. A progress bar with a maximum of zero would be misleading.

![The Task progress dialogue showing a saved revision and one completed task out of three](folio/screens/report.jpg)

The call to `flush` asks the draft to finish saving before the report reads the server. If a save fails, the editor keeps its recovery controls. The session checks keep a late response from opening over a different page. If the page changes during the request, the revision and save checks ask you to try again. The report is a snapshot. Close it and reopen it for a new count.

## Edit together

Open **Drift launch** in two browser profiles. In each, use **Settings** to choose a different display name. Copy the page URL from one profile to the other. These names label changes and comments. Anyone can pick any name.

Open **Task progress** in one window and leave it open. In the second, tick **Get approval for the copy** and wait for **Saved**. Close the report in the first window. Look for the second tick and open the report again. You should see a newer version with two tasks complete.

To follow the change, look in the browser’s Network panel. The POST to `/api/pages/:id` carries the page and the revision it started from. The handler in `app/main.blood` calls `req.json_action<Page>` to read the request. In `app/store.blood`, `save_page` checks the revision inside the SQLite write transaction. When the save succeeds, an event on `/api/events` tells the other window which page changed.

**Try a conflict.** In one window, set the Network panel to offline and change the title. In the other, give the page a different title and wait for **Saved**. Reconnect the first window. If you see **Retry**, choose it. Folio detects the conflict when it receives the newer version. If you retry before that update arrives, the server returns HTTP 409 with the latest copy. Choose **Review changes** and compare the titles. Select **Save a copy** to keep both. Reopen the original checklist and change its title back to **Drift launch** before continuing.

Folio can combine edits to separate blocks. Editing the same title forces a decision. Keep a tab open until it saves. Local recovery relies on unencrypted browser storage. You can check for unsent copies in **Settings → Recover local drafts**.

## Track a launch

Return to **Projects** and choose **Board**. The four cards should look familiar. Each column groups records by their **Status** property.

![The Projects board with Drift website waiting to start and three other studio jobs](folio/screens/board.jpg)

Select the arrow on **Drift website** and choose **In progress**. Click the card title to open its page. Put the cursor at the end of its last block. Press Enter to start a new line. If that creates another task, press Enter once more to leave the list. Type `@` followed by the title of your launch checklist and choose it from the results. Wait for the edit to save.

Follow the new link. Expand the **1 backlink** row below the checklist and look for **Drift website**. Folio rebuilds this link index in the same transaction that saves the page. Open the project again, return to **Studio home** and switch to **Table**. **Drift website** now has the same status here as on the board. Both views read the same record.

Reopen **Drift launch**. Select **Test the contact form** on your checklist and use **Comment on selection** to ask who can try it. Reply from the other profile. Complete the task and reopen the report. The count should be three of three. Move the project to **In review** when the studio is ready. The checklist reports work done, while the project status remains a decision for the team.

## Build and verify

With everything saved, copy your checklist URL. Stop development with Ctrl+C, then run these commands from the same project root.

```sh
plasma test
plasma build
./bin/app
```

Visit the saved URL again. Check that the tasks, discussion and progress report survived a restart. Choose **Page options → Version history**. Select an earlier version with fewer ticks and choose **Restore this version**. Confirm the restore and check **Task progress** again. You should see fewer tasks complete at a higher version number. The restore is a new edit. You can return to the fully checked version the same way.

![Folio on a phone showing the launch checklist with its three tasks complete](folio/screens/mobile.jpg)

To try a phone on a trusted network, stop the server, then run `HOST=0.0.0.0 ./bin/app`. On the phone, use your computer’s LAN address with the printed port and the same `/p/` path. Anyone who can reach that address can change the workspace. Stop the server when you finish.

Run the native app on a matching machine with `bin/app`, `public/` and `data/` in their original positions. Keep `licenses/` and `public/third-party.txt` with your copy. For a clean studio on a new path, use `FOLIO_DB=another.sqlite ./bin/app`. For a backup, stop the server and copy the original SQLite file and any companion files together. A Markdown or CSV export leaves out history and discussions.

For another experiment, add a fourth task to the template. Create a new launch checklist, open the report and compare it with the old one. Only newly created pages pick up the new template.
