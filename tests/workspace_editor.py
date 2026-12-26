"""Edit actual rich text in Folio. Assert the saved wire data and the reopened document."""
from urllib.parse import urlsplit

from playwright.sync_api import expect

from workspace_store import read


def check(browser, origin):
    context = browser.new_context(viewport={'width': 1320, 'height': 920})
    context.set_default_timeout(6500)
    page = context.new_page()
    failures = []
    page.on('pageerror', lambda e: failures.append(e.stack))
    page.on('console', lambda c: failures.append(c.text) if c.type == 'error' else None)
    remote = []
    page.on('request', lambda req: remote.append(req.url) if not req.url.startswith((origin + '/', 'blob:')) else None)
    try:
        page.goto(origin)
        expect(page.locator('.collection')).to_be_visible()
        expect(page.locator('.collection tr[data-row]')).to_have_count(4)
        page.locator('a.internal-link[href="/p/notes"]').click()
        expect(page.locator('.page-title')).to_have_value('Weekly notes')
        page.go_back()
        expect(page.locator('.page-title')).to_have_value('Studio home')
        page.locator('.quick').get_by_text('New page', exact=True).click()
        title = page.locator('.page-title')
        expect(title).to_have_value('')
        doc = urlsplit(page.url).path.split('/')[-1]
        title.fill('Type and arrange')
        title.press('Enter')
        field = page.locator('.ProseMirror')
        expect(field).to_be_focused()
        blocks = field.locator(':scope > .block')
        key = page.keyboard.press
        type_text = page.keyboard.type

        def command(text, kind):
            type_text('/' + text)
            expect(page.locator('.commands .focused')).to_contain_text(kind)
            key('Enter')

        def saved():
            key('ControlOrMeta+s')
            expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')
            snapshot = read(origin, doc)
            assert snapshot['state']['title'] == 'Type and arrange'
            block_ids = [b['id'] for b in snapshot['state']['blocks']]
            assert all(block_ids) and len(set(block_ids)) == len(block_ids)
            return snapshot['state']['blocks']

        command('h2', 'Heading 2')
        type_text('Review')
        key('Enter')
        type_text('Small type')
        for _ in range(4):
            key('Shift+ArrowLeft')
        page.locator('.format-bar [aria-label^="Bold"]').click()
        expect(field.locator('strong')).to_have_text('type')
        key('ArrowRight')
        key('Enter')
        type_text('[] Send proof')
        expect(blocks.last).to_have_attribute('data-type', 'todo')
        key('ControlOrMeta+Enter')
        expect(blocks.last).to_have_attribute('data-checked', 'true')
        key('Enter')
        type_text('Ask Maya')
        key('Enter')
        key('Enter')
        command('toggle', 'Toggle list')
        type_text('References')
        key('Enter')
        type_text('Draft notes')
        expect(blocks.last).to_have_attribute('data-depth', '1')
        field.get_by_role('button', name='Collapse block').click()
        expect(blocks.last).to_be_hidden()
        field.get_by_role('button', name='Expand block').click()
        expect(blocks.last).to_be_visible()
        lines = saved()
        assert [b['type'] for b in lines] == ['h2', 'paragraph', 'todo', 'todo', 'toggle', 'paragraph'], lines
        assert lines[1]['runs'][-1]['bold'] and lines[1]['runs'][-1]['text'] == 'type'
        assert lines[2]['checked'] and not lines[3]['checked']
        assert lines[5]['depth'] == 1
        page.reload()
        expect(blocks).to_have_count(6)
        expect(field.locator('strong')).to_have_text('type')
        expect(field.get_by_role('button', name='Mark incomplete')).to_have_count(1)
        assert [b['id'] for b in lines] == blocks.evaluate_all('nodes=>nodes.map(n=>n.dataset.block)')

        def options(index, label):
            blocks.nth(index).hover()
            page.get_by_role('button', name='Block actions', exact=True).click()
            page.locator('.block-menu').get_by_text(label, exact=True).click()

        options(1, 'Move up')
        expect(blocks.first).to_have_text('Small type')
        options(4, 'Duplicate')
        expect(blocks).to_have_count(8)
        expect(blocks.nth(6)).to_have_text('References')
        expect(blocks.nth(7)).to_have_text('Draft notes')
        options(6, 'Delete')
        expect(blocks).to_have_count(6)
        key('ControlOrMeta+z')
        expect(blocks).to_have_count(8)
        key('ControlOrMeta+Shift+z')
        expect(blocks).to_have_count(6)
        options(1, 'Turn into')
        page.locator('.popup').get_by_text('Quote', exact=True).click()
        expect(blocks.nth(1)).to_have_attribute('data-type', 'quote')
        options(1, 'Colour')
        page.locator('.popup').get_by_text('Violet', exact=True).click()
        assert saved()[1]['tone'] == 'violet'

        page.get_by_role('button', name='Continue writing').click()
        key('Shift+Tab')
        type_text('Notes for @studio')
        expect(page.locator('.commands .focused')).to_have_text('Studio home')
        key('Enter')
        expect(blocks.last.locator('a')).to_have_attribute('href', '/p/home')
        key('Enter')
        type_text('Example')
        for _ in range(7):
            key('Shift+ArrowLeft')
        key('ControlOrMeta+k')
        url = page.get_by_label('Web address or email link')
        url.fill('missing scheme')
        page.get_by_role('button', name='Apply link', exact=True).click()
        expect(page.locator('dialog .notice')).to_be_visible()
        url.fill('https://example.org/text')
        url.press('Enter')
        expect(blocks.last.locator('a')).to_have_attribute('href', 'https://example.org/text')
        key('Enter')
        command('code', 'Code')
        type_text('a()')
        key('Enter')
        type_text('b()')
        key('ControlOrMeta+Enter')
        type_text('1. A')
        key('Enter')
        type_text('B')
        expect(blocks.last).to_have_attribute('data-index', '2.')
        key('Enter')
        key('Enter')
        type_text('**bold**')
        expect(blocks.last.locator('strong')).to_have_text('bold')
        key('Shift+Enter')
        type_text('`code`')
        expect(blocks.last.locator('code')).to_have_text('code')
        key('Enter')
        command('divider', 'Divider')
        expect(field.locator('.b-divider')).to_have_count(1)
        lines = saved()
        assert any(b['type'] == 'code' and b['runs'][0]['text'] == 'a()\nb()' for b in lines), lines
        assert any(run['code'] for b in lines for run in b['runs'])
        assert doc in read(origin, 'home/backlinks')
        page.reload()
        expect(blocks).to_have_count(len(lines))
        expect(blocks.nth(1)).to_have_text('Review')
        expect(field.locator('a[href="/p/home"]')).to_have_text('Studio home')
        expect(field.locator('a[target="_blank"]')).to_have_attribute('href', 'https://example.org/text')
        assert not failures and not remote, (failures, remote)
    except BaseException:
        print('URL', page.url, 'errors', failures, 'external', remote)
        print('Blocks', page.locator('.ProseMirror > .block').evaluate_all(
            '(nodes) => nodes.map(n=>[n.dataset.type,n.dataset.checked,n.dataset.depth,n.textContent.slice(0,60)])'))
        print('Notices', page.locator('.notice,#save-alert').all_text_contents())
        raise
    finally:
        context.close()
