"""Use Folio's page tree, settings and real uploads at desktop and phone sizes."""
from base64 import b64decode
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect

from workspace_store import read


PNG = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')


def journey(page, origin, phone):
    device = 'Phone' if phone else 'Desktop'
    branch, child = device + ' calendar', device + ' edition'
    copied = branch + ' (copy)'
    words = device + ' tides and currents'
    profile = device + ' editor'
    workspace = device + ' studio'
    sidebar = page.get_by_role('complementary', name='Workspace navigation')
    tree = sidebar.get_by_role('navigation', name='Pages')
    title = page.get_by_role('textbox', name='Page title')
    content = page.get_by_role('textbox', name='Page content')

    def click(locator):
        if phone:
            locator.tap()
        else:
            locator.click()

    def button(name, host=page):
        click(host.get_by_role('button', name=name, exact=isinstance(name, str)))

    def dialog(name):
        return page.get_by_role('dialog', name=name, exact=isinstance(name, str))

    def options(action):
        button('Page options')
        button(action, page.get_by_role('group', name=re.compile('^Actions for ')))

    def navigation():
        if phone:
            button('Open sidebar')
        expect(sidebar).to_be_visible()

    def current_id():
        return urlsplit(page.url).path.split('/')[-1]

    def saved():
        if not phone:
            page.keyboard.press('ControlOrMeta+s')
        expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')
        return read(origin, current_id())['state']

    def new_text(name, text):
        expect(title).to_have_value('')
        title.fill(name)
        title.press('Enter')
        expect(content).to_be_focused()
        page.keyboard.type(text)
        expect(content).to_contain_text(text)
        state = saved()
        assert state['title'] == name and state['blocks'][0]['runs'][0]['text'] == text
        return current_id()

    def attach(locator):
        with page.expect_file_chooser() as picker:
            click(locator)
        picker.value.set_files({'name': 'sample.png', 'mimeType': 'image/png', 'buffer': PNG})

    page.goto(origin)
    expect(title).to_have_value('Studio home')
    navigation()
    button('Close sidebar', sidebar)
    expect(sidebar).to_be_hidden()
    button('Open sidebar')
    button('Settings', sidebar)
    prefs = dialog('Settings')
    prefs.get_by_label('Display name').fill(profile)
    prefs.get_by_label('Workspace label').fill(workspace)
    prefs.get_by_role('combobox', name='Appearance').select_option('dark')
    button('Save settings', prefs)
    expect(prefs).to_be_hidden()
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    expect(sidebar.get_by_role('button', name='Workspace settings')).to_have_text(workspace)
    button(re.compile('^New page'), sidebar)
    root_id = new_text('New project', words)
    assert read(origin, root_id + '/history')[0]['author'] == profile

    options('Rename')
    rename = dialog('Rename page')
    rename.get_by_role('textbox').fill(branch)
    button('Save', rename)
    expect(title).to_have_value(branch)
    assert saved()['title'] == branch

    if not phone:
        title.hover()
    button('Add icon')
    page.get_by_role('searchbox', name='Find an icon').fill('rocket')
    button('rocket')
    emblem = page.get_by_role('button', name='Change icon').locator('use')
    expect(emblem).to_have_attribute('href', '/symbols.svg#rocket')
    if not phone:
        title.hover()
    button('Add cover')
    button('Twilight')
    cover = page.locator('#banner img')
    expect(cover).to_have_attribute('src', '/dusk.svg')
    if not phone:
        cover.hover()
    button('Change cover')
    attach(page.get_by_role('button', name='Upload image'))
    expect(cover).to_have_attribute('src', re.compile('^/api/media/[0-9a-f]{64}$'))
    expect(cover).to_have_js_property('naturalWidth', 1)
    source = cover.get_attribute('src')

    button('Continue writing')
    expect(content).to_be_focused()
    page.keyboard.type('/image')
    attach(page.get_by_role('option', name=re.compile('^Image')))
    expect(page.get_by_role('img', name='Uploaded image')).to_have_attribute('src', source)
    button('Edit caption')
    edit = dialog('Image caption')
    edit.get_by_label('Caption and alternative text').fill('Tide chart')
    button('Save', edit)
    photo = page.get_by_role('img', name='Tide chart')
    expect(photo).to_have_attribute('src', source)
    state = saved()
    assert state['icon'] == 'rocket' and source == '/api/media/' + state['cover']
    assert [b['target'] for b in state['blocks'] if b['type'] == 'image'] == [state['cover']]
    button('Add to favourites')
    page.reload()
    expect(title).to_have_value(branch)
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    expect(emblem).to_have_attribute('href', '/symbols.svg#rocket')
    expect(cover).to_have_attribute('src', source)
    expect(cover).to_have_js_property('naturalWidth', 1)
    expect(photo).to_have_attribute('src', source)
    expect(photo).to_have_js_property('naturalWidth', 1)
    expect(page.get_by_role('button', name='Remove from favourites')).to_have_attribute('aria-pressed', 'true')
    navigation()
    expect(sidebar.get_by_role('button', name='Workspace settings')).to_have_text(workspace)
    expect(tree.get_by_role('link', name=branch, exact=True)).to_have_count(2)
    if phone:
        button('Close sidebar', sidebar)
    button('Remove from favourites')
    print(device, 'settings, editor, favourite, icon, uploaded cover and captioned image survived reload.', flush=True)

    navigation()
    root = tree.get_by_role('link', name=branch, exact=True)
    expect(root).to_have_count(1)
    if not phone:
        root.hover()
    button('Add page inside ' + branch, tree)
    child_id = new_text(child, 'Nested content for ' + child)
    assert read(origin, child_id)['state']['parent'] == root_id
    options('Add from template')
    button(re.compile('^Meeting notes'), dialog('Templates'))
    expect(title).to_have_value('Meeting notes')
    expect(content).to_contain_text('Decisions')
    detail_id = current_id()
    assert read(origin, detail_id)['state']['parent'] == child_id

    navigation()
    button(re.compile('^Search'), sidebar)
    search = dialog('Search pages')
    query = search.get_by_role('combobox', name='Search pages and content')
    query.fill(words)
    expect(search.get_by_text('Search results', exact=True)).to_be_visible()
    hit = search.get_by_role('option', name=re.compile('^' + branch))
    expect(hit).to_contain_text(words)
    if phone:
        click(hit)
    else:
        query.press('Enter')
    expect(title).to_have_value(branch)
    assert current_id() == root_id

    # Duplicating the branch must retarget links inside it to the new ids.
    button('Continue writing')
    expect(content).to_be_focused()
    page.keyboard.type('Read @' + child)
    expect(page.get_by_role('option', name=child)).to_be_visible()
    page.keyboard.press('Enter')
    page_link = content.get_by_role('link', name=child, exact=True)
    expect(page_link).to_have_attribute('href', '/p/' + child_id)
    saved()
    page.reload()
    expect(page_link).to_have_attribute('href', '/p/' + child_id)

    options('Move to')
    move = dialog('Move to')
    move.get_by_role('combobox', name='Find a page').fill(child)
    expect(move.get_by_text('No matching pages')).to_be_visible()
    move.get_by_role('combobox', name='Find a page').fill('Team handbook')
    click(move.get_by_role('option', name=re.compile('^Team handbook')))
    expect(page.get_by_text('Page moved', exact=True)).to_be_visible()
    assert read(origin, root_id)['state']['parent'] == 'handbook'
    navigation()
    button('Collapse ' + branch, tree)
    expect(tree.get_by_role('link', name=child, exact=True)).to_have_count(0)
    if phone:
        button('Close sidebar', sidebar)

    with page.expect_response(lambda response: response.url == origin + '/api/import') as imported:
        options('Duplicate')
    expect(title).to_have_value(copied)
    copy_id = current_id()
    assert imported.value.status == 200 and imported.value.json() == {'id': copy_id, 'count': 3}
    assert copy_id != root_id
    index = read(origin)['pages']
    copy_child, = [p['id'] for p in index if p['parent'] == copy_id and p['title'] == child]
    copy_detail, = [p['id'] for p in index if p['parent'] == copy_child and p['title'] == 'Meeting notes']
    assert copy_child != child_id and copy_detail != detail_id
    assert read(origin, copy_id)['state']['cover'] == state['cover']
    expect(page_link).to_have_attribute('href', '/p/' + copy_child)
    navigation()
    button('Expand ' + copied, tree)
    nested = tree.get_by_role('link', name=child, exact=True)
    expect(nested).to_have_attribute('href', '/p/' + copy_child)
    click(nested)
    expect(title).to_have_value(child)
    expect(content).to_contain_text('Nested content for ' + child)
    title.fill(child + ' revised')
    assert saved()['title'] == child + ' revised'
    assert read(origin, child_id)['state']['title'] == child
    page.go_back()
    expect(title).to_have_value(copied)
    expect(cover).to_have_js_property('naturalWidth', 1)
    expect(photo).to_have_js_property('naturalWidth', 1)

    options('Move to trash')
    confirm = dialog('Move “' + copied + '” to the trash?')
    button('Move to trash', confirm)
    expect(title).to_have_value('Studio home')
    assert read(origin, copy_id)['state']['trashed']
    assert not read(origin, root_id)['state']['trashed']
    page.goto(origin + '/p/' + copy_detail)
    expect(page.get_by_role('heading', name='This page is in the trash')).to_be_visible()
    navigation()
    button(re.compile('^Trash'), sidebar)
    trash = dialog('Trash')
    button('Restore ' + copied, trash)
    expect(trash.get_by_text('Trash is empty')).to_be_visible()
    button('Close', trash)
    expect(title).to_have_value('Meeting notes')
    assert current_id() == copy_detail
    page.reload()
    expect(title).to_have_value('Meeting notes')
    expect(content).to_contain_text('Decisions')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    # A fixed theme survives reload. Follow device also reacts to a live
    # system appearance change without replacing the current document.
    page.emulate_media(color_scheme='light')
    expect(page.locator('html')).to_have_css('color-scheme', 'dark')
    navigation()
    button('Settings', sidebar)
    appearance = prefs.get_by_role('combobox', name='Appearance')
    expect(appearance).to_have_value('dark')
    appearance.select_option('system')
    button('Save settings', prefs)
    expect(prefs).to_be_hidden()
    expect(page.locator('html')).to_have_css('color-scheme', 'light')
    page.emulate_media(color_scheme='dark')
    expect(page.locator('html')).to_have_css('color-scheme', 'dark')
    print(device, 'nested pages, template, search, move, duplication, trash and restore passed.', flush=True)


def pending_navigation(page, origin):
    """A late page fetch must never move the editor away from the last chosen link."""
    page.goto(origin + '/p/notes')
    tree = page.get_by_role('navigation', name='Pages')
    title = page.get_by_role('textbox', name='Page title')
    library = tree.get_by_role('link', name='Design library', exact=True)
    notes = tree.get_by_role('link', name='Weekly notes', exact=True)
    expect(title).to_have_value('Weekly notes')
    library.click()
    expect(title).to_have_value('Design library')

    held = []
    endpoint = origin + '/api/pages/notes'
    page.route(endpoint, lambda route: held.append(route))

    def finish_late(*, invalid=False):
        with page.expect_response(endpoint) as reply:
            route, = held
            held.clear()
            if invalid:
                route.fulfill(status=200, content_type='application/json', body='null')
            else:
                route.continue_()
        assert reply.value.status == 200
        reply.value.finished()
        page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        assert title.input_value() == 'Design library'
        assert page.url == origin + '/p/library'
        expect(page.locator('.notice.error')).to_have_count(0)

    with page.expect_request(endpoint):
        page.go_back()
    expect(page).to_have_url(origin + '/p/notes')
    page.go_forward()
    expect(page).to_have_url(origin + '/p/library')
    finish_late()

    # Changing our mind via the sidebar also cancels the previous intent.
    with page.expect_request(endpoint):
        notes.click()
    library.click()
    finish_late()
    with page.expect_request(endpoint):
        page.go_back()
    expect(page).to_have_url(origin + '/p/notes')
    library.click()
    finish_late(invalid=True)

    page.unroute(endpoint)
    notes.click()
    expect(title).to_have_value('Weekly notes')
    expect(page).to_have_url(origin + '/p/notes')


def check(browser, origin):
    with browser.new_context() as context:
        context.set_default_timeout(6500)
        pending_navigation(context.new_page(), origin)
        print('Back, Forward and repeated links superseded late page replies.', flush=True)
    for phone in [False, True]:
        viewport = {'width': 390, 'height': 844} if phone else {'width': 1366, 'height': 920}
        context = browser.new_context(viewport=viewport, has_touch=phone,
                                      is_mobile=phone and browser.browser_type.name != 'firefox')
        context.set_default_timeout(6500)
        context.route(re.compile('^(?!' + re.escape(origin) + '/|blob:).*'), lambda route: route.abort())
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(error.stack))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
        page.on('request', lambda req: errors.append(req.url) if not req.url.startswith((origin + '/', 'blob:')) else None)
        try:
            journey(page, origin, phone)
            assert not errors, errors
        finally:
            context.close()
