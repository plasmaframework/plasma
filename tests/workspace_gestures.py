"""Exercise the drag paths separately from the keyboard and touch menus."""
from playwright.sync_api import expect

from workspace_store import read, save


def live_controls(page, origin):
    """Click across an actual save notification, with the pointer already down."""
    with page.expect_response(origin + '/api/events'):
        page.goto(origin + '/p/home')
    tree = page.get_by_role('navigation', name='Pages')

    def update_while_pressed(control, key, title):
        snapshot = read(origin, key)
        snapshot['state']['title'] = title
        control.hover()
        page.mouse.down()
        try:
            save(origin, key, **snapshot)
            expect(tree.get_by_role('link', name=title, exact=True)).to_be_visible()
        finally:
            page.mouse.up()

    # A sidebar rename does not change the projects shown in the linked table.
    board = page.get_by_role('button', name='Board', exact=True)
    update_while_pressed(board, 'notes', 'Updated notes')
    expect(board).to_have_attribute('aria-pressed', 'true')
    expect(page.get_by_role('region', name='Done', exact=True)).to_be_visible()

    # The toolbar stays mounted and the menu reads the latest page.
    options = page.get_by_role('button', name='Page options', exact=True)
    update_while_pressed(options, 'home', 'New studio name')
    menu = page.get_by_role('group', name='Actions for New studio name')
    menu.get_by_role('button', name='Rename', exact=True).click()
    rename = page.get_by_role('dialog', name='Rename page')
    expect(rename.get_by_role('textbox')).to_have_value('New studio name')
    rename.get_by_role('button', name='Cancel', exact=True).click()


def check(browser, origin):
    with browser.new_context(viewport={'width': 1500, 'height': 1020}) as context:
        page = context.new_page()
        page.set_default_timeout(5500)
        failures = []
        page.on('pageerror', lambda error: failures.append(error.stack))

        page.goto(origin + '/p/notes')
        lines = page.locator('.ProseMirror > .block')
        expect(lines.nth(2)).to_have_text('Decisions')
        lines.nth(2).hover()
        grip = page.get_by_role('button', name='Block actions', exact=True)
        expect(grip).to_be_visible()
        grip.drag_to(lines.first, target_position={'x': 98, 'y': 5})
        expect(lines.first).to_have_text('Decisions')
        page.keyboard.press('ControlOrMeta+s')
        expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')
        blocks = read(origin, 'notes')['state']['blocks']
        assert [b['id'] for b in blocks[:3]] == ['b3', 'b1', 'b2']
        page.reload()
        expect(lines.first).to_have_text('Decisions')
        lines.last.wait_for(state='attached')
        expect(lines.last).to_be_hidden()

        page.goto(origin)
        page.get_by_role('button', name='Board', exact=True).click()
        card = page.locator('.record[data-row="harbour"]')
        target = page.get_by_role('region', name='Done', exact=True)
        expect(target.locator('.record')).to_have_count(1)
        card.drag_to(target, source_position={'x': 4, 'y': 25})
        expect(target.locator('.record')).to_have_count(2)
        page.reload()
        expect(target.locator('.record[data-row="harbour"]')).to_be_visible()
        values = read(origin, 'harbour')['state']['values']
        assert next(c for c in values if c['id'] == 'status')['value'] == 'Done'

        tree = page.get_by_role('navigation', name='Pages')
        notes = tree.get_by_role('link', name='Weekly notes', exact=True)
        library = tree.get_by_role('link', name='Design library', exact=True)
        notes.drag_to(library)
        expect(tree.get_by_role('button', name='Collapse Design library', exact=True)).to_be_visible()
        expect(notes).to_be_visible()
        assert read(origin, 'notes')['state']['parent'] == 'library'
        notes.drag_to(tree.get_by_role('link', name='Projects', exact=True), target_position={'x': 29, 'y': 2})
        rows = tree.locator('.nav-row:not(.pinned) a')
        expect(rows.nth(1)).to_have_text('Weekly notes')
        assert read(origin, 'notes')['state']['parent'] == ''
        page.reload()
        expect(rows.nth(1)).to_have_text('Weekly notes')
        notes.hover()
        tree.get_by_role('button', name='Options for Weekly notes', exact=True).click()
        page.get_by_role('button', name='Move page down', exact=True).click()
        expect(rows.nth(2)).to_have_text('Weekly notes')
        emblem = page.get_by_role('button', name='Change icon', exact=True)
        emblem.click()
        page.get_by_role('button', name='Emoji', exact=True).click()
        page.get_by_role('searchbox', name='Find an icon').fill('wave')
        page.get_by_role('button', name='wave', exact=True).click()
        expect(emblem).to_have_text('🌊')
        page.keyboard.press('ControlOrMeta+s')
        expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')
        assert read(origin, 'home')['state']['icon'] == 'emoji-wave'
        page.reload()
        expect(emblem).to_have_text('🌊')
        live_controls(page, origin)
        assert not failures, failures
