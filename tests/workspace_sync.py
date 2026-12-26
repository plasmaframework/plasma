"""Check that two isolated Folio sessions keep their work through edits and conflicts."""
from contextlib import ExitStack
from copy import deepcopy
import re

from playwright.sync_api import expect

from workspace_store import read


def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)


def dialog(page, name):
    return page.get_by_role('dialog', name=name, exact=True)


def title(page):
    return page.get_by_role('textbox', name='Page title')


def content(page):
    return page.get_by_role('textbox', name='Page content')


def saved(page):
    expect(page.locator('#save-state')).to_have_text('Saved')


def open_notes(page):
    with page.expect_response('/api/events') as connected:
        page.goto('/p/notes')
    assert connected.value.status == 200


def client(stack, browser, origin, name, errors):
    context = stack.enter_context(browser.new_context(base_url=origin, reduced_motion='reduce'))
    page = context.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda error: errors.append(error.stack))
    page.on('request', lambda req: None if req.url.startswith((origin + '/', 'blob:')) else errors.append(req.url))
    open_notes(page)
    button(page, 'Workspace settings').click()
    settings = dialog(page, 'Settings')
    settings.get_by_label('Display name').fill(name)
    button(settings, 'Save settings').click()
    expect(settings).not_to_be_visible()
    saved(page)
    return page


def insert(page, index, text):
    block = content(page).locator('[data-block]').nth(index)
    block.click(position={'x': 10, 'y': 12})
    page.keyboard.insert_text(text)
    expect(block).to_contain_text(text)


def race(origin, first, second, edit_first, edit_second):
    """Delay a real POST so both edits start at the same revision, regardless of SSE timing."""
    endpoint = origin + '/api/pages/notes'
    held = []

    def hold(route):
        if route.request.method == 'POST' and not held:
            held.append(route)
        else:
            route.continue_()

    def post(request):
        return request.method == 'POST' and request.url == endpoint

    second.route(endpoint, hold)
    try:
        with second.expect_request(post):
            edit_second(second)
        expect(second.locator('#save-state')).to_have_attribute('data-status', 'saving')
        with first.expect_response(lambda r: post(r.request)) as winner:
            edit_first(first)
        assert winner.value.status == 200
        committed = winner.value.json()
        saved(first)
        stale = held[0].request.post_data_json
        assert stale['revision'] + 1 == committed['revision']
        with second.expect_response(lambda r: post(r.request)) as late:
            held[0].continue_()
        assert late.value.status == 409 and late.value.json() == committed
        return committed, stale
    finally:
        second.unroute(endpoint, hold)


def merge(origin, first, second):
    title(first).fill('Studio schedule')
    expect(title(second)).to_have_value('Studio schedule')
    saved(first)
    base = read(origin, 'notes')
    committed, stale = race(origin, first, second,
                            lambda p: insert(p, 0, 'Morning session'),
                            lambda p: insert(p, 1, 'Afternoon'))
    saved(second)
    for page in (first, second):
        expect(content(page)).to_contain_text('Afternoon')
        expect(content(page)).to_contain_text('Morning session')
    assert stale['revision'] == base['revision']
    expected = deepcopy(base)
    expected['revision'] += 2
    expected['state']['blocks'][0] = committed['state']['blocks'][0]
    expected['state']['blocks'][1] = stale['state']['blocks'][1]
    assert committed['state']['blocks'][0] != base['state']['blocks'][0]
    assert expected['state']['blocks'][1] != base['state']['blocks'][1]
    assert read(origin, 'notes') == expected
    return base


def conflict(origin, first, second, theirs, mine):
    committed, stale = race(origin, first, second,
                            lambda p: title(p).fill(theirs), lambda p: title(p).fill(mine))
    button(second, 'Review changes').click()
    review = dialog(second, 'Review changes')
    for name in (theirs, mine):
        expect(review.get_by_role('heading', name=name, exact=True)).to_be_visible()
    assert read(origin, 'notes') == committed and stale['state']['title'] == mine
    return review, committed, stale['state']


def copy_saved(origin, page, local, suffix):
    expected = local['title'] + suffix
    expect(title(page)).to_have_value(expected)
    saved(page)
    key = page.url.rsplit('/', 1)[-1]
    assert key != 'notes'
    copy = read(origin, key)
    assert copy['revision'] == 1
    assert copy['state'] == {**local, 'rank': copy['state']['rank'], 'title': expected}


def review_changes(origin, first, second):
    review, committed, local = conflict(origin, first, second, 'Proposed plan', 'Revised plan')
    with second.expect_download() as download:
        button(review, 'Download edits').click()
    markdown = download.value.path().read_text()
    assert markdown.startswith('# Revised plan') and 'Afternoon' in markdown
    button(review, 'Keep mine').click()
    expect(title(first)).to_have_value('Revised plan')
    saved(second)
    assert read(origin, 'notes') == dict(revision=committed['revision'] + 1, state=local)

    review, committed, _ = conflict(origin, first, second, 'Shared plan', 'Unused draft')
    button(review, 'Use server copy').click()
    confirm = dialog(second, 'Discard your unsaved edits?')
    button(confirm, 'Cancel').click()
    expect(review.get_by_role('heading', name='Unused draft')).to_be_visible()
    button(review, 'Use server copy').click()
    button(confirm, 'Discard').click()
    expect(title(second)).to_have_value('Shared plan')
    saved(second)
    assert read(origin, 'notes') == committed

    review, committed, local = conflict(origin, first, second, 'Team plan', 'Independent plan')
    button(review, 'Save a copy').click()
    copy_saved(origin, second, local, ' (my edits)')
    assert read(origin, 'notes') == committed
    open_notes(second)
    expect(title(second)).to_have_value('Team plan')


def discussion(origin, first, second):
    for page in (first, second):
        button(page, 'Comments').click()
    left, right = [p.get_by_role('complementary', name='Comments') for p in (first, second)]
    question, answer = 'Can we move the workshop?', 'Yes, Tuesday works.'
    left.get_by_role('textbox', name='Add a comment').fill(question)
    button(left, 'Comment').click()
    expect(right.get_by_text(question, exact=True)).to_be_visible()
    button(right, 'Reply').click()
    expect(right.get_by_text('Reply to Morgan')).to_be_visible()
    right.get_by_role('textbox', name='Add a comment').fill(answer)
    button(right.locator('form'), 'Reply').click()
    expect(left.get_by_text(answer, exact=True)).to_be_visible()
    button(left, 'Resolve').click()
    expect(left).to_contain_text('No open comments')
    expect(right).to_contain_text('No open comments')
    button(right, 'Resolved').click()
    expect(right.get_by_text(answer, exact=True)).to_be_visible()
    button(right, 'Reopen').click()
    expect(left.get_by_text(answer, exact=True)).to_be_visible()
    expect(right).to_contain_text('No resolved threads')
    root, reply = read(origin, 'notes/comments')['comments']
    assert (root['body'], root['author']) == (question, 'Morgan')
    assert root['revision'] == 3 and not root['resolved']
    assert (reply['body'], reply['author'], reply['parent']) == (answer, 'Zoë', root['id'])
    for page in (first, second):
        button(page, 'Close comments').click()
    return [root, reply]


def restore(origin, first, second, base, comments):
    head = read(origin, 'notes')
    button(first, 'Page options').click()
    button(first, 'Version history').click()
    history = dialog(first, 'Version history')
    expect(history.get_by_role('heading', name=head['state']['title'])).to_be_visible()
    expect(history).to_contain_text('Morning session')
    expect(button(history, 'Restore this version')).to_have_count(0)
    revision = base['revision']
    history.get_by_role('button', name=re.compile(rf'^Version {revision}\b')).click()
    expect(history.get_by_role('heading', name=base['state']['title'])).to_be_visible()
    expect(history).not_to_contain_text('Morning session')
    assert read(origin, 'notes') == head
    button(history, 'Restore this version').click()
    button(dialog(first, f'Restore version {revision}?'), 'Restore').click()
    expect(history).not_to_be_visible()
    expect(title(second)).to_have_value(base['state']['title'])
    expect(content(second)).not_to_contain_text('Afternoon')
    saved(first)
    assert read(origin, 'notes') == dict(revision=head['revision'] + 1, state=base['state'])
    assert read(origin, f"notes/history/{head['revision']}") == head
    assert read(origin, 'notes/comments')['comments'] == comments


def drafts(page):
    button(page, 'Workspace settings').click()
    button(dialog(page, 'Settings'), 'Recover local drafts').click()
    return dialog(page, 'Local drafts')


def interrupted(origin, first, second):
    # Keep reads, the event stream and reload working. Fail only this tab's
    # POSTs, including any save it attempts as the document is unloaded.
    endpoint = origin + '/api/pages/notes'
    failed = []

    def offline(route):
        if route.request.method == 'POST':
            failed.append(route.request.post_data_json)
            route.abort()
        else:
            route.continue_()

    def fail(name, text=None):
        first.route(endpoint, offline)
        title(first).fill(name)
        if text:
            insert(first, 0, text)
        expect(first.locator('#save-state')).to_have_text('Unsaved')
        expect(title(first)).to_have_value(name)
        assert failed[-1]['state']['title'] == name
        return failed[-1]

    head = read(origin, 'notes')
    retry = fail('Retry after interruption')
    assert read(origin, 'notes') == head
    first.unroute(endpoint, offline)
    button(first, 'Retry').click()
    saved(first)
    expect(title(second)).to_have_value(retry['state']['title'])
    head = read(origin, 'notes')
    assert head == dict(revision=retry['revision'] + 1, state=retry['state'])

    local = fail('Draft during outage', 'Offline agenda')
    first.once('dialog', lambda prompt: prompt.accept())
    with first.expect_response('/api/events'):
        first.reload()
    first.unroute(endpoint, offline)
    expect(title(first)).to_have_value(head['state']['title'])
    assert read(origin, 'notes') == head
    title(second).fill('Later server changes')
    expect(title(first)).to_have_value('Later server changes')
    current = read(origin, 'notes')
    recovery = drafts(first)
    recovery.locator('summary').filter(has_text='Draft during outage').click()
    expect(recovery).to_contain_text('based on version ' + str(local['revision']))
    expect(recovery.get_by_text('Offline agenda', exact=False)).to_be_visible()
    button(recovery, 'Recover a copy').click()
    copy_saved(origin, first, local['state'], ' (recovered)')
    expect(content(first)).to_contain_text('Offline agenda')
    expect(content(second)).not_to_contain_text('Offline agenda')
    assert read(origin, 'notes') == current
    expect(drafts(first)).to_contain_text('No other drafts on this device.')


def check(browser, origin):
    errors = []
    with ExitStack() as stack:
        first = client(stack, browser, origin, 'Morgan', errors)
        second = client(stack, browser, origin, 'Zoë', errors)
        base = merge(origin, first, second)
        review_changes(origin, first, second)
        comments = discussion(origin, first, second)
        restore(origin, first, second, base, comments)
        interrupted(origin, first, second)
    assert not errors, errors
