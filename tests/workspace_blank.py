"""Restore the last visible Folio page from the empty workspace screen."""
import re

from playwright.sync_api import expect

from workspace_store import read


def journey(page, observer, origin, phone):
    name = 'Phone notebook' if phone else 'Desktop notebook'
    text = 'Notes for the first week'
    main = page.get_by_role('main')
    empty = main.get_by_role('heading', name='Start your workspace')
    title = main.get_by_role('textbox', name='Page title')
    content = main.get_by_role('textbox', name='Page content')
    sidebar = page.get_by_role('complementary', name='Workspace navigation')
    remote_empty = observer.get_by_role('heading', name='Start your workspace')
    remote_title = observer.get_by_role('textbox', name='Page title')
    remote_links = observer.get_by_role('navigation', name='Pages').get_by_role('link')

    def press(label, host=page):
        control = host.get_by_role('button', name=label, exact=isinstance(label, str))
        if phone:
            control.tap()
        else:
            control.click()

    def trash(*, pending=False):
        if pending:
            endpoint = origin + '/api/pages/' + address.rsplit('/', 1)[1]
            held = []
            page.route(endpoint, lambda route: held.append(route) if route.request.method == 'POST'
                       else route.continue_())
            with page.expect_request(lambda req: req.url == endpoint and req.method == 'POST'):
                title.fill(name)
                page.keyboard.press('ControlOrMeta+s')
        press('Page options')
        press('Move to trash', page.get_by_role('group', name='Actions for ' + name))
        if pending:
            with page.expect_response(lambda res: res.url == endpoint and res.request.method == 'POST') as saved:
                held.pop().continue_()
            assert saved.value.status == 200
            page.unroute(endpoint)
        confirm = page.get_by_role('dialog', name=f'Move “{name}” to the trash?')
        press('Move to trash', confirm)
        expect(empty).to_be_visible()
        expect(page).to_have_url(origin + '/')
        expect(remote_empty).to_be_visible()
        expect(remote_links).to_have_count(0)
        expect(observer).to_have_url(origin + '/')

    def restored():
        # A reload alone used to mask a stale welcome screen. Check both
        # the currently open editor and the persisted copy at the same URL.
        expect(title).to_have_value(name)
        expect(content).to_contain_text(text)
        expect(page).to_have_url(address)
        expect(empty).to_have_count(0)
        expect(remote_title).to_have_value(name)
        expect(observer).to_have_url(address)
        page.reload()
        expect(title).to_have_value(name)
        expect(content).to_contain_text(text)
        expect(page).to_have_url(address)

    with observer.expect_response(origin + '/api/events') as connected:
        observer.goto(origin)
    assert connected.value.status == 200
    expect(remote_empty).to_be_visible()
    expect(remote_links).to_have_count(0)
    page.goto(origin)
    expect(empty).to_be_visible()
    press('New page', main)
    expect(title).to_have_value('')
    expect(page).to_have_url(re.compile(re.escape(origin) + r'/p/[\w-]+$'))
    address = page.url
    expect(observer).to_have_url(address)
    expect(remote_title).to_have_value('')
    title.fill(name)
    title.press('Enter')
    expect(content).to_be_focused()
    page.keyboard.type(text)
    expect(content).to_contain_text(text)
    expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')
    page.reload()
    expect(title).to_have_value(name)
    expect(remote_title).to_have_value(name)

    # A confirmation must use the title and revision of the in-flight save.
    name += ' revised'
    trash(pending=True)
    press('Undo')
    restored()

    # An open rename prompt must not overwrite a newer change from another tab.
    press('Page options')
    press('Rename', page.get_by_role('group', name='Actions for ' + name))
    rename = page.get_by_role('dialog', name='Rename page')
    rename.get_by_role('textbox').fill('Superseded title')
    name += ' by Jules'
    remote_title.fill(name)
    observer.keyboard.press('ControlOrMeta+s')
    expect(title).to_have_value(name)
    press('Save', rename)
    expect(page.locator('.notice.error')).to_contain_text('This page has changed')
    expect(title).to_have_value(name)
    assert read(origin, address.rsplit('/', 1)[1])['state']['title'] == name

    trash()
    if phone:
        press('Open sidebar')
    press(re.compile('^Trash'), sidebar)
    dialog = page.get_by_role('dialog', name='Trash')
    press('Restore ' + name, dialog)
    expect(dialog.get_by_role('button', name='Restore ' + name)).to_have_count(0)
    press('Close', dialog)
    restored()

    if not phone:
        # Both contexts share this disposable database. Return to zero
        # visible pages before opening the workspace on the phone.
        trash()


def check(browser, origin):
    for phone in [False, True]:
        viewport = {'width': 390, 'height': 844} if phone else {'width': 1366, 'height': 920}
        mobile = phone and browser.browser_type.name != 'firefox'
        with (browser.new_context() as other,
              browser.new_context(viewport=viewport, has_touch=phone, is_mobile=mobile) as context):
            context.set_default_timeout(6500)
            other.set_default_timeout(6500)
            observer = other.new_page()
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(error.stack))
            observer.on('pageerror', lambda error: errors.append(error.stack))
            journey(page, observer, origin, phone)
            assert not errors, errors
