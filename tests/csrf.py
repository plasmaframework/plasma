"""Compare synchroniser token policy with the locked middleware and check strict defaults."""
from itertools import product

from differential import compare, generated, native, reference

SITE = 'https://app.test'
CLIENT = 'https://client.test'
TOKEN = 'f07a' * 16
NAMES = ['X-CSRF-Token', 'X-XSRF-Token', 'Csrf-Token']
VALID = (NAMES[0], TOKEN)


def case(**overrides):
    row = dict(method='POST', path='/edit', headers=[], form=[], key='_csrf', names=NAMES, field='_csrf',
               safe=['GET', 'HEAD', 'OPTIONS'], origins=None, missing=False,
               origin_hook=False, value_hook=False, error_hook=False, stored=TOKEN)
    return {**row, **overrides}


def corpus():
    for method, origin, submitted, missing, error in product(
            ['HEAD', 'GET', 'OPTIONS', 'POST', 'DELETE', 'PATCH', 'PUT'],
            [[], [('Origin', SITE)], [('Origin', CLIENT)], [('Referer', SITE + '/entry?t=1')],
             [('Origin', CLIENT), ('Referer', SITE)], [('Origin', ''), ('Referer', SITE + ':443/page')],
             [('Origin', 'null')], [('Origin', 'https://app.test:8443')]],
            [[], [VALID], [(NAMES[1], '  ' + TOKEN + '  ')], [(NAMES[2], TOKEN + 'x')],
             [(NAMES[0], ''), (NAMES[1], TOKEN)], [(NAMES[0], 'different'), (NAMES[1], TOKEN)]],
            [False, True], [False, True]):
        yield case(method=method, headers=origin + submitted, missing=missing, error_hook=error)
    for key, field, value, custom, name in product(
            ['_csrf', 'guard'], ['_csrf', 'field'], ['', '   ', '  ' + TOKEN, 'wrong', TOKEN],
            [False, True], ['', 'My-Token']):
        form = [(field, value), (field, 'ignored')]
        headers = [('Origin', SITE)]
        if name:
            headers.append((name, value))
        yield case(headers=headers, key=key, field=field, form=form, names=[name] if name else [],
                   value_hook=custom)
    for path, origin, source, policy in product(
            ['/edit', '/elsewhere'], [SITE, CLIENT, 'https://remote.test'],
            [[VALID], [('X-Local-Token', TOKEN)], [('X-Local-Token', 'bad'), VALID]],
            [None, [], [SITE, CLIENT], [CLIENT], 'resolve']):
        for custom in [False, True]:
            yield case(path=path, headers=[('Origin', origin), *source], value_hook=custom,
                       origins=None if policy == 'resolve' else policy, origin_hook=policy == 'resolve')
    for method, safe, stored in product(['GET', 'POST'], [[], ['POST'], ['HEAD', 'GET']], ['', TOKEN]):
        yield case(method=method, safe=safe, stored=stored)


def main():
    cases = list(corpus())
    stricter = [case(headers=[('Referer', 'invalid'), VALID], missing=True),
                case(headers=[VALID], missing=True)]
    with generated('csrf', ['runtime/csrf.blood', 'runtime/csrf_tests.blood']) as app:
        expected = reference('blood-csrf.mjs', cases)
        assert {row['status'] for row in expected} == {202, 403, 422}
        count = compare(cases, expected, native(app, cases))
        assert all(r['status'] == 202 for r in reference('blood-csrf.mjs', stricter))
        stricter[1]['missing'] = False
        for observed in native(app, stricter):
            assert observed == dict(status=403, body='Forbidden: invalid CSRF origin', existing=True)
    print(f'CSRF: {count} paired outcomes and two stricter native origin checks passed')


if __name__ == '__main__':
    main()
