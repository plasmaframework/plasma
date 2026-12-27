"""Exercise Plasma's shared controls against real Folio records and commands."""
import re

from playwright.sync_api import expect

from workspace_tables import HARBOUR, button, table, title


def highlighted(control, option):
    expect(option).to_have_attribute('data-highlighted', 'true')
    identifier = option.get_attribute('id')
    assert identifier
    expect(control).to_have_attribute('aria-activedescendant', identifier)


def commands(page):
    trigger = button(page, 'Sort')
    trigger.focus()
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


def status(page):
    start = button(table(page), f'Status for {HARBOUR}, In progress')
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
    start.press('Enter')
    box.press('ArrowDown')
    box.press('Enter')
    expect(box).to_have_count(0)
    updated = button(table(page), f'Status for {HARBOUR}, In review')
    expect(updated).to_be_visible()
    page.reload()
    expect(updated).to_be_visible()


def notices(page):
    comments = button(page, 'Comments')
    comments.hover()
    hint = page.get_by_role('tooltip', name='Comments', exact=True)
    expect(hint).to_be_visible()
    expect(comments).to_have_attribute('aria-describedby', hint.get_attribute('id'))
    page.keyboard.press('Escape')
    expect(hint).to_be_hidden()
    page.mouse.move(0, 0)
    page.evaluate("""async () => {
      const {toast, action} = await import('/ui.js')
      toast('First message')
      toast('Latest message', '', action('Undo', () => toast('Restored')))
    }""")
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
    page.evaluate("""async () => (await import('/ui.js')).toast('Try again', 'error')""")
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


def touch(page, origin):
    page.goto(origin + '/p/home')
    title(page, 'Studio home')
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
    page.touchscreen.tap(5, 5)
    expect(actions).to_have_count(0)
    expect(page.locator('.bar-hint:visible')).to_have_count(0)
    assert page.evaluate('document.body.scrollWidth <= innerWidth')


def check(browser, origin):
    errors = []
    with browser.new_context(viewport={'width': 1180, 'height': 810}, reduced_motion='reduce') as context:
        page = context.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(origin + '/p/home')
        title(page, 'Studio home')
        expect(table(page).get_by_role('link')).to_have_count(4)
        commands(page)
        status(page)
        notices(page)
        search(page)
    for width in (390, 320):
        with browser.new_context(viewport={'width': width, 'height': 760}, has_touch=True,
                                 reduced_motion='reduce') as context:
            page = context.new_page()
            page.set_default_timeout(7500)
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            touch(page, origin)
    assert not errors, errors
