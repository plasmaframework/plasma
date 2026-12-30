"""Order, failure propagation and session ownership for native providers."""
from itertools import permutations, product

from differential import compare, generated, native, reference


def cases():
    def row(mode='', bearer=None, api=None, user=None, denial='default'):
        return dict(mode=mode, bearer=bearer, api=api, user=user, denial=denial)

    orders = list(permutations(('custom', 'key', 'token', 'account')))
    scenarios = [row(), row(user=0), row(user=False), row(user='yes'), row('yes'), row('no'),
                 row('error'), row('read'), row('forget', user='stale'), row(user='error'),
                 row('no', 'TOKEN yes', 'error', 'yes'), row('yes', 'Token error', 'yes', 'error'),
                 row('error', 'wrong', 'yes', False), row('read', 'Basic yes', 'no', 'yes'),
                 row('forget', 'Token yes', 'error', 'no'), row('', 'token  yes', 'yes', 'yes'),
                 row('', 'token no', 'yes', 'yes'), row('', 'Other token', 'yes', None),
                 row('', 'Token', '', 'yes'), row('', 'token\tyes', None, 'error'),
                 row(api='error'), row(api=''), row(api='no'), row(bearer='token error')]
    for order, case, denial in product(orders, scenarios, ['default', 'login', 'own', 'error']):
        yield case | dict(order=order, denial=denial)
    for mode, value in product(['fields-check', 'fields-error'], [None, '', 'yes', 'no', 'error']):
        yield row(mode, api=value, user='keep') | dict(order=orders[0])


def check(app):
    rows = list(cases())
    expected = reference('blood-auth-providers.mjs', rows)
    actual = native(app, rows)
    assert len(rows) == 2314
    assert {row['status'] for row in expected} == {0, 200, 303, 401, 403}
    assert {row['error'] for row in expected} == {
        '', 'reader failed', 'parser failed', 'verifier failed', 'custom failed', 'denial failed', 'invalidation failed'}
    assert sum(row['rotated'] for row in expected) == 1
    assert all(row['hasOther'] for row in expected)
    print(compare(rows, expected, actual), 'native decisions matched across all 24 orders, four denial paths and form parsing')


if __name__ == '__main__':
    with generated('auth_providers', ['runtime/auth.blood', 'runtime/auth_providers.blood']) as app:
        check(app)
