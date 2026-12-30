"""Drive a freshly seeded Folio workspace with a Playwright browser."""
from contextlib import contextmanager
import csv
from io import StringIO
import re
import sys
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from workspace_picker import cancel_file, choose_file as select_file
from workspace_store import read


HARBOUR = 'Harbour identity'
NEW_ROW = 'Tide, "Studies"'


def button(scope, label):
    return scope.get_by_role('button', name=label, exact=True)


def title(page, text):
    expect(page.get_by_role('textbox', name='Page title', exact=True)).to_have_value(text)


def table(page, name='Projects'):
    return page.get_by_role('table', name=name, exact=True)


def edit_value(page, field, row, old, new):
    button(page, f'{field} for {row}' + (f', {old}' if old else '')).click()
    editor = page.get_by_role('group', name='Edit ' + field, exact=True)
    editor.get_by_label(field, exact=True).fill(new)
    button(editor, 'Save').click()
    expect(editor).to_be_hidden()
    expect(button(page, f'{field} for {row}, {new}')).to_be_visible()


def linked_view(page, origin):
    page.goto(origin + '/p/home')
    title(page, 'Studio home')
    expect(table(page).get_by_role('link')).to_have_count(4)
    edit_value(page, 'Owner', HARBOUR, 'Maya Chen', 'Lee, Zoë')
    page.reload()
    expect(button(table(page), f'Owner for {HARBOUR}, Lee, Zoë')).to_be_visible()
    page.get_by_role('link', name='Open database Projects', exact=True).click()
    expect(page).to_have_url(origin + '/p/projects')
    title(page, 'Projects')
    expect(button(table(page), f'Owner for {HARBOUR}, Lee, Zoë')).to_be_visible()


def add_property_and_record(page):
    button(table(page), 'Add property').click()
    form = page.get_by_role('dialog', name='New property')
    form.get_by_label('Name', exact=True).fill('Estimate')
    form.get_by_label('Property type').select_option(label='Number')
    button(form, 'Save property').click()
    expect(form).to_be_hidden()
    expect(button(table(page), 'Edit property Estimate')).to_be_visible()

    button(page, 'New record').click()
    form = page.get_by_role('dialog', name='New record')
    form.get_by_label('Name', exact=True).fill(NEW_ROW)
    form.get_by_role('combobox', name='Status').select_option(label='In progress')
    button(form, 'Create').click()
    expect(form).to_be_hidden()
    expect(table(page).get_by_role('link')).to_have_count(5)
    edit_value(page, 'Estimate', NEW_ROW, '', '12.5')
    button(table(page), f'Status for {NEW_ROW}, In progress').click()
    page.get_by_role('listbox', name='Status', exact=True).get_by_role('option', name='In review', exact=True).click()
    expect(button(table(page), f'Status for {NEW_ROW}, In review')).to_be_visible()
    page.reload()
    expect(button(table(page), f'Estimate for {NEW_ROW}, 12.5')).to_be_visible()
    expect(button(table(page), f'Status for {NEW_ROW}, In review')).to_be_visible()


def download(page, action, filename):
    # Keep the exact name supplied by Folio separate from the filesystem
    # name suggested by the browser. WebKit on Linux replaces spaces.
    authored = page.evaluate_handle("""() => {
        const names = []
        const inspect = event => {
            if (event.target.matches('a[download]')) {
                names.push(event.target.download)
                document.removeEventListener('click', inspect, true)
            }
        }
        document.addEventListener('click', inspect, true)
        return names
    }""")
    with page.expect_download() as saved:
        if action == 'Export view as CSV':
            panel = page.get_by_role('menu', name='Database options', exact=True)
            panel.get_by_role('menuitem', name=action, exact=True).click()
        else:
            button(page, action).click()
    assert authored.json_value() == [filename]
    authored.dispose()
    if sys.platform == 'linux' and page.context.browser.browser_type.name == 'webkit':
        filename = filename.replace(' ', '_')
    assert saved.value.suggested_filename == filename, saved.value.suggested_filename
    return saved.value.path().read_bytes()


def board_and_row(page, origin):
    button(page, 'Board').click()
    progress = page.get_by_role('region', name='In progress', exact=True)
    review = page.get_by_role('region', name='In review', exact=True)
    button(progress, 'Move ' + HARBOUR).click()
    page.get_by_role('listbox', name='Status', exact=True).get_by_role('option', name='In review', exact=True).click()
    expect(review.get_by_role('article')).to_have_count(3)
    expect(progress.get_by_role('article')).to_have_count(0)
    edit_value(page, 'Owner', HARBOUR, 'Lee, Zoë', 'Zoë, Lin')
    page.reload()
    expect(button(review, f'Owner for {HARBOUR}, Zoë, Lin')).to_be_visible()
    review.get_by_role('link', name=HARBOUR, exact=True).click()
    expect(page).to_have_url(origin + '/p/harbour')
    title(page, HARBOUR)
    expect(button(page, f'Status for {HARBOUR}, In review')).to_be_visible()
    edit_value(page, 'Due date', HARBOUR, '2027-01-08', '2027-02-16')
    page.reload()
    title(page, HARBOUR)
    expect(button(page, f'Due date for {HARBOUR}, 2027-02-16')).to_be_visible()
    button(page, 'Page options').click()
    markdown = download(page, 'Export Markdown', HARBOUR + '.md')
    text = markdown.decode('utf-8')
    assert text.startswith('# Harbour identity\n') and '## Next steps' in text, text
    assert 'Narrow the lettering to two options' in text and '- [' in text, text
    crumbs = page.get_by_role('navigation', name='Breadcrumbs')
    crumbs.get_by_role('link', name='Projects', exact=True).click()
    expect(button(review, f'Due date for {HARBOUR}, 2027-02-16')).to_be_visible()
    button(page, 'Table').click()
    expect(table(page).get_by_role('link')).to_have_count(5)
    return markdown


def export_view(page):
    button(page, 'Filter').click()
    form = page.get_by_role('group', name='Filter rows')
    form.get_by_role('combobox', name='Filter property').select_option(label='Status')
    form.get_by_role('combobox', name='Filter value').select_option(label='In review')
    button(form, 'Apply').click()
    rows = table(page).get_by_role('link')
    expect(rows).to_have_count(3)
    ascending = ['Cove packaging', HARBOUR, NEW_ROW]
    for order in (ascending, ascending[::-1]):
        button(page, 'Sort').click()
        page.get_by_role('menu', name='Sort by').get_by_role('menuitem', name='Name', exact=True).click()
        expect(rows).to_have_text(order)
    page.reload()
    expect(rows).to_have_text(ascending[::-1])
    button(page, 'Database options').click()
    data = download(page, 'Export view as CSV', 'Projects.csv')
    actual = list(csv.reader(StringIO(data.decode('utf-8-sig'))))
    assert actual == [
        ['Name', 'Status', 'Owner', 'Due date', 'Estimate'],
        [NEW_ROW, 'In review', '', '', '12.5'],
        [HARBOUR, 'In review', 'Zoë, Lin', '2027-02-16', ''],
        ['Cove packaging', 'In review', 'Noah Kim', '2027-01-12', ''],
    ], actual
    button(page, 'Remove filter').click()
    expect(rows).to_have_count(5)
    button(page, 'Remove sort').click()
    expect(button(page, 'Remove sort')).to_have_count(0)
    return data


def choose_file(page, filename, data):
    dialog = page.get_by_role('dialog', name='Import', exact=True)
    if filename.endswith('.csv'):
        command, mime = 'CSV database', 'text/csv'
    else:
        command, mime = 'Markdown or plain text', 'text/markdown'
    select_file(page, dialog.get_by_role('button', name=command).click,
                {'name': filename, 'mimeType': mime, 'buffer': data})
    return dialog


def imports(page, origin, data, markdown):
    before = read(origin)
    button(page, 'Import').click()
    picker = page.get_by_role('dialog', name='Import', exact=True)
    cancel_file(page, picker.get_by_role('button', name='CSV database').click, '.csv,text/csv',
                {'name': 'Cancelled.csv', 'mimeType': 'text/csv', 'buffer': data})
    expect(picker).to_be_visible()
    expect(picker.locator('.dialog-notices')).to_have_count(0)
    expect(page).to_have_url(origin + '/p/projects')
    dialog = choose_file(page, 'Malformed.csv', b'Name,Status\r\n"Empty,Done\r\n')
    expect(dialog).to_contain_text('Close the quoted field in CSV row 2.')
    expect(page).to_have_url(origin + '/p/projects')
    assert read(origin) == before
    choose_file(page, 'Project snapshot.csv', data)
    expect(dialog).to_be_hidden()
    title(page, 'Project snapshot')
    page.reload()
    copy = table(page, 'Project snapshot')
    expect(copy.get_by_role('link')).to_have_text([NEW_ROW, HARBOUR, 'Cove packaging'])
    expect(button(copy, f'Due date for {HARBOUR}, 2027-02-16')).to_be_visible()
    expect(button(copy, f'Owner for {HARBOUR}, Zoë, Lin')).to_be_visible()
    edit_value(page, 'Estimate', NEW_ROW, '12.5', '7')
    copy_url = page.url

    button(page, 'Import').click()
    dialog = choose_file(page, 'Imported.md', markdown)
    expect(dialog).to_be_hidden()
    title(page, HARBOUR)
    expect(page).not_to_have_url(origin + '/p/harbour')
    return copy_url, page.url


def multiline_cells(page):
    original = b'"Name","Notes"\r\n"Tide","Morning\r\nEvening"\r\n"Reef","Clear"\r\n'
    button(page, 'Import').click()
    expect(choose_file(page, 'Observations.csv', original)).to_be_hidden()
    sheet = table(page, 'Observations')
    cell = sheet.get_by_role('button', name='Notes for Tide')
    group = page.get_by_role('group', name='Edit Notes')
    text = group.get_by_role('textbox', name='Notes')

    def export():
        page.reload()
        expect(sheet.get_by_role('link')).to_have_count(2)
        button(page, 'Database options').click()
        return download(page, 'Export view as CSV', 'Observations.csv')

    cell.click()
    expect(text).to_have_value('Morning\nEvening')
    button(group, 'Save').click()
    expect(group).to_be_hidden()
    assert export() == original

    cell.click()
    text.fill('Morning')
    text.press('Shift+Enter')
    text.press_sequentially('Sunset')
    expect(text).to_have_value('Morning\nSunset')
    text.press('Enter')
    expect(group).to_be_hidden()
    edited = original.replace(b'Morning\r\nEvening', b'Morning\nSunset')
    assert export() == edited

    # A text value cannot be displayed by the native numeric control.
    # Saving an untouched control must keep the existing value.
    button(sheet, 'Edit property Notes').click()
    form = page.get_by_role('dialog', name='Edit property')
    form.get_by_label('Property type').select_option(label='Number')
    button(form, 'Save property').click()
    expect(form).to_be_hidden()
    cell.click()
    expect(group.get_by_role('spinbutton')).to_have_value('')
    button(group, 'Save').click()
    expect(group).to_be_hidden()
    assert export() == edited


def unchecked_filter(page):
    sheet = table(page, 'Observations')
    button(sheet, 'Add property').click()
    form = page.get_by_role('dialog', name='New property')
    form.get_by_label('Name', exact=True).fill('Approved')
    form.get_by_label('Property type').select_option(label='Checkbox')
    button(form, 'Save property').click()
    expect(form).to_be_hidden()
    # Tide has been explicitly unchecked and Reef has never been changed.
    button(sheet, 'Approved for Tide').click()
    button(sheet, 'Approved for Tide, true').click()
    expect(button(sheet, 'Approved for Tide, false')).to_have_attribute('aria-pressed', 'false')
    expect(button(sheet, 'Approved for Reef')).to_have_attribute('aria-pressed', 'false')
    button(page, 'Filter').click()
    filters = page.get_by_role('group', name='Filter rows')
    filters.get_by_role('combobox', name='Filter property').select_option(label='Approved')
    filters.get_by_role('combobox', name='Filter value').select_option(label='false')
    button(filters, 'Apply').click()
    expect(button(page, 'Remove filter')).to_be_visible()
    expect(sheet.get_by_role('link')).to_have_text(['Tide', 'Reef'])
    button(sheet, 'Approved for Reef').click()
    expect(sheet.get_by_role('link')).to_have_text(['Tide'])


def long_code_fence(page):
    code = b'print("Hello, world")\n' * 800
    data = b'# Example\n\n~~~python\n' + code + b'~~~\n'
    button(page, 'Import').click()
    expect(choose_file(page, 'Example.md', data)).to_be_hidden()
    title(page, 'Example')
    page.reload()
    title(page, 'Example')
    button(page, 'Page options').click()
    assert code in download(page, 'Export Markdown', 'Example.md')


def persisted_pages(page, origin, copy_url, markdown_url):
    # A fresh profile cannot recover these edits from local drafts.
    # Check the result after the live index has caught up. An assertion
    # against the initial document alone can miss a later replacement.
    def visit(url):
        target = urlsplit(url).path.rsplit('/', 1)[1]

        def replay(response):
            link = urlsplit(response.url)
            return link.path == '/api/changes' and parse_qs(link.query).get('watch') == [target]

        with page.expect_response(replay) as ready:
            page.goto(url)
        assert ready.value.status == 200 and ready.value.json()['pages'] == []

    visit(copy_url)
    copy = table(page, 'Project snapshot')
    expect(button(copy, f'Estimate for {NEW_ROW}, 7')).to_be_visible()
    expect(button(copy, f'Owner for {HARBOUR}, Zoë, Lin')).to_be_visible()
    visit(markdown_url)
    title(page, HARBOUR)
    content = page.get_by_role('textbox', name='Page content')
    expect(content).to_contain_text('Next steps')
    expect(content).to_contain_text('Narrow the lettering to two options')
    expect(button(page, f'Owner for {HARBOUR}, Zoë, Lin')).to_have_count(0)

    # Imported rows and pages have their own identities.
    visit(origin + '/p/home')
    expect(table(page).get_by_role('link')).to_have_count(5)
    expect(button(table(page), f'Estimate for {NEW_ROW}, 12.5')).to_be_visible()
    expect(button(table(page), f'Owner for {HARBOUR}, Zoë, Lin')).to_be_visible()
    expect(button(table(page), f'Status for {HARBOUR}, In review')).to_be_visible()
    expect(button(table(page), f'Due date for {HARBOUR}, 2027-02-16')).to_be_visible()


@contextmanager
def session(browser, origin):
    errors = []

    def external(route):
        errors.append('Unexpected external request to ' + route.request.url)
        route.abort()

    with browser.new_context(viewport={'width': 1536, 'height': 1000}, accept_downloads=True) as context:
        context.route(re.compile('^(?!' + re.escape(origin) + '/)https?://'), external)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(10000)
        yield page
    assert not errors, errors


def check(browser, origin):
    with session(browser, origin) as page:
        linked_view(page, origin)
        add_property_and_record(page)
        markdown = board_and_row(page, origin)
        data = export_view(page)
        copy_url, markdown_url = imports(page, origin, data, markdown)
        multiline_cells(page)
        unchecked_filter(page)
        long_code_fence(page)
    with session(browser, origin) as page:
        persisted_pages(page, origin, copy_url, markdown_url)
    print(f'{browser.browser_type.name} Folio tables, board, row properties, CSV and Markdown passed.')
