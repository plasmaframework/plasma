"""Compare external authentication using two independent, offline HTTP fixtures."""
from differential import compare, generated, native, reference

SITES = {
    'github': ('https://github.com/login/oauth/access_token', 'https://api.github.com/user'),
    'facebook': ('https://graph.facebook.com/oauth/access_token',
                 'https://graph.facebook.com/me?fields=id,name,email,picture'),
    'x': ('https://api.x.com/2/oauth2/token',
          'https://api.x.com/2/users/me?user.fields=profile_image_url,verified,description,url'),
    'google': ('https://oauth2.googleapis.com/token', 'https://openidconnect.googleapis.com/v1/userinfo'),
}
ISSUERS = {'oidc': 'https://login.invalid/tenant', 'auth0': 'https://login.invalid/',
           'okta': 'https://login.invalid/organisation/', 'microsoft': 'https://login.microsoftonline.com/common/v2.0'}
EMAILS = 'https://api.github.com/user/emails'
TOKEN = dict(access_token='sample', refresh_token='renew', token_type='Bearer', expires_in=12.25,
             scope='email, read\ufeffwrite  read', id_token='opaque')
PROFILES = {'github': dict(id=4, login='sample'), 'facebook': dict(id='account', name='Demo'),
            'x': {'data': dict(id='account', username='reader', name='Demo')}}


def wire(url, body, status=200):
    return dict(url=url, status=status, body=body)


def case(service, *, custom=False, direct=False, callback='valid', target='/accounts/../items?a=1#b',
         token=TOKEN, profile=None, meta=None, refresh=None, emails=None, failure=None):
    issuer = ISSUERS.get(service, '')
    endpoint, user = SITES.get(service, ('https://accounts.invalid/token', 'https://accounts.invalid/user'))
    metadata = dict(issuer=issuer, authorization_endpoint='https://login.invalid/start?lang=en&state=old',
                    token_endpoint=endpoint, userinfo_endpoint=user)
    if meta is not None:
        metadata.update(meta)
    if profile is None:
        profile = PROFILES.get(service, dict(sub='account', email='reader@example.invalid'))
    if emails is None:
        emails = [dict(email='a', verified=True), dict(email='b', verified=False, primary=True),
                  dict(email='c', verified=True, primary=True)]
    wires = [wire(endpoint, token), wire(user, profile)]
    if issuer and not direct:
        wires.insert(0, wire(issuer.rstrip('/') + '/.well-known/openid-configuration', metadata))
    if service == 'github':
        wires.append(wire(EMAILS, emails))
    if failure is not None:
        wires[failure]['status'] = 503
    return dict(service=service, issuer=issuer, metadata=metadata if direct else None, custom=custom, callback=callback,
                returnTo=target, key='pending' if custom else '__auth', wires=wires,
                refresh=wire(endpoint, refresh) if refresh is not None else None)


def cases():
    for service in (*SITES, *ISSUERS):
        yield case(service)
        yield case(service, custom=True)
        for failure in range(len(case(service)['wires'])):
            yield case(service, failure=failure)
        for kind in ('missing', 'state', 'absent', 'denied', 'code'):
            yield case(service, callback=kind)
        for token in [[], {}, {'error': 'rejected', 'error_description': 'service unavailable'},
                      {'access_token': 'sample', 'scope': ''}, TOKEN | {'expires_in': 'abc'}]:
            yield case(service, token=token)
        for refresh in [{'access_token': 'next'}, TOKEN | {'refresh_token': 'replaced', 'scope': 'new'},
                        {'error': 'invalid grant'}]:
            yield case(service, refresh=refresh)
        yield case(service, token={'access_token': 'sample'}, refresh=TOKEN)
        yield case(service, profile={})
        for target in ['//other.invalid', 'https://other.invalid', '', '/inbox', '/a/..//b', '/a?x=%20#tab']:
            yield case(service, target=target, custom=True)
        if service in ISSUERS:
            yield case(service, direct=True, custom=True)
            for prop in ('issuer', 'authorization_endpoint', 'token_endpoint', 'userinfo_endpoint'):
                yield case(service, meta={prop: ''})
            yield case(service, meta={'authorization_endpoint': 'https://login.invalid/start?lang=a&lang=b&state=a&state=b'})
    yield case('github', profile={'id': 5, 'email': 'primary'})
    yield case('github', profile={'id': 7, 'email': None}, emails=[])
    yield case('github', emails=[{'email': 'first', 'verified': True}])
    yield case('x', profile={'data': {'id': 'account'}})
    yield case('x', profile={'data': {'id': 'account', 'username': 'test'}})


def check(app):
    rows = list(cases())
    expected = reference('blood-external-auth.mjs', rows)
    actual = native(app, rows)
    assert len(rows) == 234 and sum(len(t['calls']) for t in expected) == 479
    assert sum(bool(t['error']) for t in expected) == 131
    assert all(not item['pending'] for item in expected)
    assert {item['provider'] for item in expected if item['account']} == set(SITES) | set(ISSUERS)
    print(compare(range(len(rows)), expected, actual), 'external sign-in cases matched across eight providers,',
          sum(len(t['calls']) for t in actual), 'HTTP calls and', sum(bool(t['error']) for t in actual), 'errors')


if __name__ == '__main__':
    with generated('external_auth', ['runtime/' + name + '.blood' for name in
                                     ('external_auth', 'oauth_tokens', 'oauth_identity', 'oauth_providers')], http=True) as app:
        check(app)
