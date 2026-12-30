"""Exercise Plasma's shared controls against real Folio records and commands."""
import re

from playwright.sync_api import expect

from workspace_store import read, save
from workspace_tables import HARBOUR, button, table, title


def highlighted(control, option):
    expect(option).to_have_attribute('data-highlighted', 'true')
    identifier = option.get_attribute('id')
    assert identifier
    expect(control).to_have_attribute('aria-activedescendant', identifier)


def closed(trigger, kind):
    expect(trigger).to_have_attribute('aria-haspopup', kind)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    assert trigger.get_attribute('aria-controls') is None


def peer_edit(origin, key, **changes):
    record = read(origin, key)
    save(origin, key, record['revision'], record['state'] | changes)


def removed_target(page, origin):
    """A reply sent before removal cannot restore a trashed table or offer Retry."""
    endpoint = origin + '/api/pages/projects'
    block = page.locator('.b-database')
    for success in (True, False):
        held = []
        page.route(endpoint, lambda route: held.append(route), times=1)
        with page.expect_request(endpoint):
            page.goto(origin + '/p/home')
        expect(table(page, 'Projects names').get_by_role('link')).to_have_count(4)
        route, = held
        snapshot = route.fetch()
        assert snapshot.status == 200
        peer_edit(origin, 'projects', trashed=True)
        expect(block).to_have_text('Page unavailable')
        with page.expect_response(endpoint) as reply:
            if success:
                route.fulfill(response=snapshot)
            else:
                route.fulfill(status=404, json={'error': 'Removed'})
        reply.value.finished()
        page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        assert block.text_content() == 'Page unavailable'
        expect(block.locator('a,button')).to_have_count(0)
        peer_edit(origin, 'projects', trashed=False)
        expect(status_button(page, 'In progress')).to_be_visible()


def linked_loading(page, origin):
    """Hold the real property response while the user opens Studio home."""
    url = '**/api/pages/projects'
    held = []
    page.route(url, lambda route: held.append(route), times=2)
    with page.expect_request(url):
        page.goto(origin + '/p/home')
    title(page, 'Studio home')
    names = table(page, 'Projects names')
    expect(names.get_by_role('link')).to_have_count(4)
    expect(names.get_by_role('button')).to_have_count(0)
    block = page.locator('.b-database')
    desktop = page.viewport_size

    def positions():
        result = []
        for viewport in [{'width': 320, 'height': 680}, {'width': 390, 'height': 844},
                         {'width': 412, 'height': 915}, desktop]:
            page.set_viewport_size(viewport)
            result.append(block.evaluate("""async node => {
              await document.fonts.ready
              const top = node.nextElementSibling.getBoundingClientRect().top
              return Math.round(top - node.getBoundingClientRect().top)
            }"""))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        return result

    before = positions()
    held.pop().fulfill(status=503, json={'error': 'Try again later'})
    expect(block.get_by_role('alert')).to_contain_text('Properties unavailable')
    expect(names.get_by_role('link')).to_have_count(4)
    assert positions() == before
    with page.expect_request(url):
        button(block, 'Retry').press('Enter')
    expect(block.get_by_role('status')).to_have_text('Loading properties…')
    # Follow the actual tab order, including non-editable objects in Firefox.
    focused = block.locator(':focus')
    expect(focused).to_have_attribute('aria-label', 'Open database Projects')
    for key, label in [('Tab', HARBOUR), ('Tab', 'Cove packaging'), ('Shift+Tab', HARBOUR)]:
        page.keyboard.press(key)
        expect(focused).to_have_attribute('aria-label', 'Open ' + label)
    # Another writer renames a sibling while the first row has focus.
    peer_edit(origin, 'cove', title='Updated packaging')
    expect(names.get_by_role('link', name='Open Updated packaging')).to_be_visible()
    expect(focused).to_have_attribute('aria-label', 'Open ' + HARBOUR)
    held.pop().continue_()
    expect(status_button(page, 'In progress')).to_be_visible()
    expect(table(page).get_by_role('link')).to_have_count(4)
    expect(block.get_by_role('status')).to_have_count(0)
    assert positions() == before
    expect(focused).to_have_attribute('aria-label', 'Open ' + HARBOUR)
    page.keyboard.press('Enter')
    title(page, HARBOUR)
    peer_edit(origin, 'cove', title='Cove packaging')
    # A press must still land if the response arrives between down and up.
    page.route(url, lambda route: held.append(route), times=1)
    with page.expect_request(url):
        page.goto(origin + '/p/home')
    title(page, 'Studio home')
    # A change elsewhere replaces the index, but leaves Projects intact.
    peer_edit(origin, 'notes', title='Monday update')
    tree = page.get_by_role('navigation', name='Pages')
    expect(tree.get_by_role('link', name='Monday update', exact=True)).to_be_visible()
    names.get_by_role('link', name='Open ' + HARBOUR).hover()
    page.mouse.down()
    try:
        held.pop().continue_()
        expect(status_button(page, 'In progress')).to_be_visible()
    finally:
        page.mouse.up()
    title(page, HARBOUR)
    peer_edit(origin, 'notes', title='Weekly notes')
    page.goto(origin + '/p/home')
    title(page, 'Studio home')
    # A saved filter must never briefly reveal the other names on reload.
    button(page, 'Filter').click()
    page.get_by_label('Filter value', exact=True).fill('Cove')
    button(page, 'Apply').click()
    expect(table(page).get_by_role('link')).to_have_text(['Cove packaging'])
    page.route(url, lambda route: held.append(route), times=1)
    with page.expect_request(url):
        page.reload()
    expect(block.get_by_role('status')).to_have_text('Loading properties…')
    expect(block.get_by_role('link')).to_have_count(1)
    expect(block.get_by_role('link', name='Open database Projects')).to_be_visible()
    held.pop().continue_()
    expect(table(page).get_by_role('link')).to_have_text(['Cove packaging'])
    button(page, 'Remove filter').click()
    expect(table(page).get_by_role('link')).to_have_count(4)


def commands(page):
    trigger = button(page, 'Sort')
    trigger.focus()
    closed(trigger, 'menu')
    trigger.press('Enter')
    menu = page.get_by_role('menu', name='Sort by')
    items = menu.get_by_role('menuitem')
    expect(items).to_have_count(4)
    expect(items.first).to_be_focused()
    page.keyboard.press('End')
    expect(items.last).to_be_focused()
    page.keyboard.press('Home')
    expect(items.first).to_be_focused()
    page.keyboard.press('o')
    expect(menu.get_by_role('menuitem', name='Owner')).to_be_focused()
    page.keyboard.press('Escape')
    expect(menu).to_have_count(0)
    expect(trigger).to_be_focused()
    # Match the adjacent declaration used by the pinned menu.Portal in
    # tests/menus.py, including inside the non-editable linked database.
    for arrow, edge, key, target in [('ArrowDown', items.first, 'Tab', 'Database options'),
                                     ('ArrowUp', items.last, 'Shift+Tab', 'Sort')]:
        trigger.press(arrow)
        expect(edge).to_be_focused()
        expect(trigger).to_have_attribute('aria-expanded', 'true')
        expect(trigger).to_have_attribute('aria-controls', menu.get_attribute('id'))
        page.keyboard.press(key)
        expect(menu).to_have_count(0)
        expect(button(page, target)).to_be_focused()
        closed(trigger, 'menu')
    trigger.press('Enter')
    page.keyboard.press('o')
    page.keyboard.press('Enter')
    expect(button(page, 'Remove sort')).to_be_visible()
    expect(trigger).to_be_focused()
    trigger.click()
    expect(menu).to_be_visible()
    button(page, 'Filter').click()
    expect(menu).to_have_count(0)
    # The popover around a form must leave native editing keys alone.
    field = page.get_by_label('Filter value', exact=True)
    expect(field).to_be_focused()
    field.fill('Cove')
    for key in ('ArrowDown', 'ArrowUp', 'Home', 'End'):
        field.press(key)
        expect(field).to_be_focused()
        expect(field).to_have_value('Cove')
    field.press('Escape')
    expect(field).to_have_count(0)
    expect(button(page, 'Filter')).to_be_focused()
    expect(table(page).get_by_role('link')).to_have_count(4)
    button(page, 'Filter').press('Enter')
    form = page.get_by_role('group', name='Filter rows')
    button(form, 'Apply').press('Tab')
    expect(trigger).to_be_focused()
    expect(form).to_have_count(0)
    responsive_forms(page)


def responsive_forms(page):
    desktop = page.viewport_size
    owner = button(table(page), f'Owner for {HARBOUR}, Maya Chen')
    owner.press('Enter')
    editor = page.get_by_label('Owner', exact=True)
    draft = 'Draft Zoë'
    editor.fill(draft)
    editor.press('Shift+ArrowLeft')
    page.set_viewport_size({'width': 320, 'height': 490})
    expect(owner).to_be_in_viewport(ratio=.95)
    expect(editor).to_be_in_viewport(ratio=.95)
    # Scrolling a table off screen must not count as cancelling its form.
    page.locator('#scroll').evaluate('node => node.scrollTop = 0')
    expect(owner).not_to_be_in_viewport()
    expect(editor).to_be_focused()
    expect(editor).to_have_value(draft)
    assert editor.evaluate('node => [node.selectionStart, node.selectionEnd]') == [len(draft) - 1, len(draft)]
    editor.press('Escape')
    expect(editor).to_have_count(0)
    expect(owner).to_be_focused()
    expect(owner).to_be_in_viewport(ratio=.95)
    owner.press('Enter')
    expect(editor).to_have_value('Maya Chen')
    editor.press('Escape')
    trigger = button(page, 'Filter')
    trigger.press('Enter')
    field = page.get_by_label('Filter value', exact=True)
    field.fill('Cove')
    page.set_viewport_size(desktop)
    expect(field).to_be_focused()
    expect(field).to_have_value('Cove')
    button(page, 'Sort').click()
    expect(field).to_have_count(0)
    expect(page.get_by_role('menu', name='Sort by')).to_be_visible()
    page.keyboard.press('Escape')
    expect(button(page, 'Sort')).to_be_focused()
    expect(table(page).get_by_role('link')).to_have_count(4)


def status_button(page, value):
    return button(table(page), f'Status for {HARBOUR}, {value}')


def status(page):
    start = status_button(page, 'In progress')
    closed(start, 'listbox')
    start.click()
    box = page.get_by_role('listbox', name='Status', exact=True)
    expect(box).to_be_focused()
    selected = box.get_by_role('option', name='In progress')
    expect(selected).to_have_attribute('aria-selected', 'true')
    highlighted(box, selected)
    box.press('ArrowDown')
    highlighted(box, box.get_by_role('option', name='In review'))
    box.press('Escape')
    expect(box).to_have_count(0)
    expect(start).to_be_focused()
    for key in ('ArrowUp', 'ArrowDown'):
        start.press(key)
        expect(box).to_be_focused()
        expect(start).to_have_attribute('aria-expanded', 'true')
        expect(start).to_have_attribute('aria-controls', box.get_attribute('id'))
        highlighted(box, selected)
        box.press('Escape')
        closed(start, 'listbox')
    start.press('Enter')
    box.press('ArrowDown')
    box.press('Enter')
    expect(box).to_have_count(0)
    updated = status_button(page, 'In review')
    expect(updated).to_be_visible()
    expect(updated).to_be_focused()
    page.reload()
    expect(updated).to_be_visible()


def live_table(page, browser, origin, errors):
    def change(peer, before, after):
        field = status_button(peer, before)
        field.focus()
        field.press('Enter')
        peer.get_by_role('option', name=after, exact=True).click()
        expect(status_button(peer, after)).to_be_visible()

    with browser.new_page(viewport={'width': 950, 'height': 500}, reduced_motion='reduce') as peer:
        peer.set_default_timeout(7500)
        peer.on('pageerror', lambda exc: errors.append(str(exc)))
        peer.goto(origin + '/p/home')
        title(peer, 'Studio home')
        # A scroll queued by focus may arrive after the panel opens. A
        # subsequent user scroll that moves the trigger must still dismiss it.
        scrolled = status_button(peer, 'In review').evaluate("""async node => {
            await document.fonts.ready
            node.scrollIntoView({block: 'center'})
            node.focus()
            node.click()
            await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
            return document.querySelector('#scroll').scrollTop
        }""")
        assert scrolled > 0
        box = peer.get_by_role('listbox', name='Status', exact=True)
        expect(box).to_be_focused()
        peer.locator('#scroll').evaluate('scroller => scroller.scrollBy(0, -25)')
        expect(box).to_have_count(0)
        trigger = button(page, 'Sort')
        trigger.press('Enter')
        expect(page.get_by_role('menu', name='Sort by')).to_be_visible()
        change(peer, 'In review', 'In progress')
        field = status_button(page, 'In progress')
        expect(field).to_be_visible()
        expect(page.locator('.menu.popup')).to_have_count(0)
        expect(trigger).to_be_focused()

        field.focus()
        field.press('Enter')
        expect(page.get_by_role('listbox', name='Status', exact=True)).to_be_focused()
        change(peer, 'In progress', 'In review')
        expect(status_button(page, 'In review')).to_be_focused()
        expect(page.locator('.menu.popup')).to_have_count(0)

        # Keep unsaved input available. A stale submission must fail without
        # replacing either the pending text or the collaborator's status.
        owner = button(table(page), f'Owner for {HARBOUR}, Maya Chen')
        owner.press('Enter')
        editor = page.get_by_label('Owner', exact=True)
        editor.fill('Draft owner')
        with page.expect_response('**/api/changes?*') as update:
            change(peer, 'In review', 'In progress')
        assert update.value.status == 200
        expect(editor).to_be_focused()
        expect(editor).to_have_value('Draft owner')
        editor.press('Enter')
        expect(page.locator('#notices')).to_contain_text('This page has changed')
        expect(editor).to_have_value('Draft owner')
        editor.press('Escape')
        expect(status_button(page, 'In progress')).to_be_visible()
        expect(owner).to_be_focused()
        button(page.locator('#notices'), 'Dismiss').click()

        # Removing the entire linked database bypasses a table redraw.
        # Its detached listbox must close and stay closed on restoration.
        peer.goto(origin + '/p/projects')
        title(peer, 'Projects')
        button(peer, 'Page options').click()
        button(peer, 'Move to trash').click()
        confirm = peer.get_by_role('dialog', name='Move “Projects” to the trash?')
        status_button(page, 'In progress').press('ArrowDown')
        expect(page.get_by_role('listbox', name='Status', exact=True)).to_be_focused()
        button(confirm, 'Move to trash').click()
        expect(table(page)).to_have_count(0)
        expect(page.locator('.menu.popup')).to_have_count(0)
        button(peer.locator('#notices'), 'Undo').click()
        expect(owner).to_be_visible()
        expect(page.locator('.menu.popup')).to_have_count(0)

    owner.press('Enter')
    editor.fill('Draft owner')
    editor.press('Enter')
    expect(button(table(page), f'Owner for {HARBOUR}, Draft owner')).to_be_focused()


def notices(page, module='/ui.js'):
    comments = button(page, 'Comments')
    comments.hover()
    hint = page.get_by_role('tooltip', name='Comments', exact=True)
    expect(hint).to_be_visible()
    expect(comments).to_have_attribute('aria-describedby', hint.get_attribute('id'))
    page.keyboard.press('Escape')
    expect(hint).to_be_hidden()
    page.mouse.move(0, 0)
    page.evaluate("""async url => {
      const {toast, action} = await import(url)
      toast('First message')
      toast('Latest message', '', action('Undo', () => toast('Restored')))
    }""", module)
    notice = page.locator('#notices .notice')
    expect(notice).to_have_count(1)
    expect(notice).to_contain_text('Latest message')
    expect(button(notice, 'Undo')).to_be_visible()
    page.keyboard.press('F6')
    expect(page.locator('#notices')).to_be_focused()
    button(notice, 'Undo').click()
    expect(notice).to_have_count(1)
    expect(notice).to_contain_text('Restored')
    button(notice, 'Dismiss').click()
    expect(notice).to_have_count(0)
    button(page, 'Page options').click()
    button(page.get_by_role('group', name=re.compile('^Actions for ')), 'Move to').click()
    move = page.get_by_role('dialog', name='Move to')
    field = move.get_by_role('combobox', name='Find a page')
    expect(field).to_be_focused()
    field.press('ArrowDown')
    highlighted(field, move.get_by_role('option', name='Workspace level'))
    field.fill('xyzzy-no-match')
    expect(move.get_by_role('option')).to_have_count(0)
    assert field.get_attribute('aria-activedescendant') is None
    field.press('Enter')
    expect(move).to_be_visible()
    page.evaluate("""async url => (await import(url)).toast('Try again', 'error')""", module)
    expect(move.locator('.notice')).to_have_text('Try again')
    expect(notice).to_have_count(0)
    field.press('Escape')
    expect(move).to_have_count(0)
    expect(page.locator('.dialog-notices')).to_have_count(0)


def search(page):
    shortcut = 'Meta+k' if page.evaluate('/Mac/.test(navigator.platform)') else 'Control+k'
    page.keyboard.press(shortcut)
    dialog = page.get_by_role('dialog', name='Search pages')
    field = dialog.get_by_role('combobox', name='Search pages and content')
    rows = dialog.get_by_role('listbox', name='Page results').get_by_role('option')
    expect(field).to_be_focused()
    expect(rows).to_have_count(12)
    field.press('ArrowUp')
    highlighted(field, rows.last)
    field.press('ArrowDown')
    highlighted(field, rows.first)
    field.fill('é' * 129)
    expect(dialog.get_by_text('Use a shorter phrase.')).to_be_visible()
    expect(rows).to_have_count(0)
    assert field.get_attribute('aria-activedescendant') is None
    field.fill('no-such-page-231')
    expect(dialog.get_by_text('Search results', exact=True)).to_be_visible()
    expect(rows).to_have_count(0)
    field.press('Enter')
    expect(field).to_be_focused()
    field.press('Escape')
    expect(dialog).to_have_count(0)
    title(page, 'Studio home')
    page.keyboard.press(shortcut)
    # Choose the second title before the full-text response arrives. A reply
    # may add rows, but it must not change which page Enter will open.
    held = []
    page.route('**/api/search?*', lambda route: held.append(route), times=1)
    with page.expect_request('**/api/search?*'):
        field.fill('Harbour')
    expect(rows).to_have_count(2)
    field.press('ArrowUp')
    expect(rows.last).to_contain_text(HARBOUR)
    highlighted(field, rows.last)
    route, = held
    route.fulfill(response=route.fetch())
    expect(dialog.get_by_text('Search results', exact=True)).to_be_visible()
    highlighted(field, rows.nth(1))
    field.press('Enter')
    expect(dialog).to_have_count(0)
    title(page, HARBOUR)
    expect(page.locator('.bar-hint:visible')).to_have_count(0)


def touch(page, origin, before, after, *, outside=None):
    page.goto(origin + '/p/home')
    title(page, 'Studio home')
    field = status_button(page, before)
    field.scroll_into_view_if_needed()
    field.tap()
    page.get_by_role('option', name=after, exact=True).tap()
    expect(status_button(page, after)).to_be_focused()
    expect(page.locator('.menu.popup')).to_have_count(0)
    button(page, 'Open sidebar').tap()
    sidebar = page.get_by_role('complementary', name='Workspace navigation')
    sidebar.get_by_role('button', name=re.compile('^Search')).tap()
    picker = page.get_by_role('dialog', name='Search pages')
    query = picker.get_by_role('combobox', name='Search pages and content')
    query.fill('Team handbook')
    match = picker.get_by_role('option', name=re.compile('^Team handbook'))
    expect(picker.get_by_text('Search results', exact=True)).to_be_visible()
    match.tap()
    title(page, 'Team handbook')
    expect(picker).to_have_count(0)
    button(page, 'Page options').tap()
    actions = page.get_by_role('group', name='Actions for Team handbook')
    expect(actions).to_be_visible()
    rect = actions.bounding_box()
    assert rect['x'] >= 0 and rect['x'] + rect['width'] <= page.viewport_size['width'] + 1, rect
    current = page.url
    if outside is None:
        page.touchscreen.tap(5, 5)
    else:
        outside.tap()
    expect(actions).to_have_count(0)
    expect(page).to_have_url(current)
    title(page, 'Team handbook')
    expect(page.locator('.bar-hint:visible')).to_have_count(0)
    assert page.evaluate('document.body.scrollWidth <= innerWidth')


def check(browser, origin):
    errors = []
    with browser.new_context(viewport={'width': 1180, 'height': 810}, reduced_motion='reduce') as context:
        page = context.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        removed_target(page, origin)
        linked_loading(page, origin)
        commands(page)
        status(page)
        live_table(page, browser, origin, errors)
        notices(page)
        search(page)
    for width, before, after in [(390, 'In progress', 'In review'), (320, 'In review', 'In progress')]:
        with browser.new_context(viewport={'width': width, 'height': 760}, has_touch=True,
                                 reduced_motion='reduce') as context:
            page = context.new_page()
            page.set_default_timeout(7500)
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            touch(page, origin, before, after)
    assert not errors, errors
