"""Measure floating placement, flipping, sizing, alignment, polling and cleanup."""
from differential import compare
from ui_pages import document, run


def check(browser, origin, engine):
    def observe(pinned):
        with document(browser, origin, 'anchor', pinned, 'blood-anchor.mjs', ['ui-motion.mjs']) as page:
            return page.evaluate('() => probe.observe()')

    expected = observe(True)
    assert len(expected) == 72 + 432
    assert [row[0] for row in expected[:5]] == ['TypeError'] * 5
    assert expected[7][1:-1] == expected[8][1:-1] and not expected[8][-1]
    count = compare([row[0] for row in expected], expected, observe(False))
    print(engine, count, 'anchor observations matched @remix-run/ui 0.16.0')


if __name__ == '__main__':
    run('anchor', check)
