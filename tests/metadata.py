"""Compare standalone metadata edits. Keep wire validation in its own tests."""
from collections import Counter
from differential import compare, generated, native, reference


def fields():
    common = ('', ' ', '; ; ', 'x y=z', 'a=', '=oops', 'café', '\ufeffx', '\u0085tag', '\vhello\f',
              'one,two', r'back\slash', 'a;b', 'quote"', '\n', '🐚', 'a  b', '*')
    for kind in ('vary', 'media', 'disposition', 'cache', 'cookie', 'set', 'tags', 'csp'):
        for value in common:
            yield dict(kind=kind, value=value, init=False)
        for value in (common if kind != 'cache' else ('',)):
            yield dict(kind=kind, value=value, init=True)

    def cases(kind, values):
        for value in values:
            yield dict(kind=kind, value=value, init=False)

    for prefix in ('text/plain; charset', 'Attachment; filename', 'a', 'a=1; path'):
        kind = {'t': 'media', 'A': 'disposition', 'a': 'set' if ';' in prefix else 'cookie'}[prefix[0]]
        for part in ('', ' ', 'a=b', '""', ' "abc" extra', r'"a\";b"', r'"\a\\b"', 'a\\', 'a\\;b',
                     ' "   test   "', ' "unclosed; charset=utf-8', ' "a\\', 'a\\\nb', '"a\\\nb"',
                     '"a;b"junk; x=2', '\u00a0x\ufeff', '💾', ';bad name; id="y"', ' = ;x'):
            yield from cases(kind, [prefix + '\t= ' + part + '; b=c; boundary=test'])
    yield from cases('media', ['text/html', ' text/HTML ; unknown=x; boundary=AB; Charset=utf-8; CHARSET=2',
                               'any; boundary; boundary=tail; charset=; charset=tail',
                               'any; boundary="x y"; Boundary=diff; charset="a ; \\"b\\""',
                               'multipart/form-data;\n charset \t= utf-8; BOUNDARY="AaB03x"'])
    yield from cases('disposition', ['form-data; name=file; filename=1; NAME=q; filename=last',
                                     'ATTACHMENT; filename=one; filename; Filename=new',
                                     'form-data; name=X; name="Y"; filename*=miss; filename=plain'])
    for ext in ("UTF-8''hello%20world%2Etxt", "iso-8859-1'en'%A3%20%80", "windows-1252''%93test%94",
                "utf-8''e%z1%%20", "UTF-8''%FF%C3", "utf8'en-us'%EF%BB%BFabc", "UTF-8''%EF%BB%BF",
                "bad encoding''oops", "not-a-charset''%c3%a9", "''abc", "bad'lang", "utf-8''",
                "ASCII''%FE%FF", "UTF-8''😀", "UTF-16''a%00", "UTF-16LE''%ff%fe%ab", "utf-16be''%fe%ff%00A",
                "UTF-8''path/to/this+that", "utf-8''a\r\nb", "utf-8''%80%21%80", "utf-8''a'quote"):
        yield from cases('disposition', ['attachment; filename=fallback; filename*=' + ext])
    for name in ('max-age', 'min-fresh', 'max-stale', 's-maxage', 'stale-while-revalidate', 'stale-if-error'):
        for part in ('', '=', '=1', '=0', '=-0', '=003', '=1.25', '="+12"', '=.5', '=5.',
                     '=3.4e2', '=1e-6', '=1e-7', '=1e20', '=1e+21', '=-1e-9', '=0xAF', '=0o77', '=0b11',
                     '=+0x20', '=2sec', '=NaN', '=-Infinity', '=infinity', '=1_2', '=9007199254740993',
                     '=1e500', '=0.10000000000000001', '=-1.2e-6', '=3.14159e-5', '=-1.234567890123456e19', '="1,2"', '= 7 ; 4'):
            yield from cases('cache', [f'extension="x, no-store", {name}=10, Public, {name.upper()}{part},no-cache="a,b"'])
    yield from cases('cache', ['PUBLIC, private, must-revalidate, no-transform, only-if-cached, immutable, '
                               'stale-if-error=12, no-store, no-cache, proxy-revalidate, must-understand',
                               'foo, PRIVATE=true, unknown="a,public",no-cache=no, max-stale'])
    yield from cases('vary', ['Origin, origin, ORIGIN', 'a,, b, x , X, c, d, e', 'x, * , y', '*,*,x', '*, x',
                              'X, x-Y, origin, foo, x-1', 'X, X-Field, Y, Z, X-Field, Z', 'Å,å,Β,β'])
    yield from cases('cookie', ['a=first; a=second; b=other; a=third; A=1', 'x; a ;a=; a=3',
                                'a=" q "; other=hi ', 'a="broken;new=1', 'a=%3B; b=a=b; =x; c,=3'])
    yield from cases('set', ['q=x; SameSite=Strict; SameSite=unknown; partitioned; secure; HTTPONLY=false',
                             'a; dOMain=x; Domain; path=/; PATH=; SameSite=LAX; Partitioned=false',
                             'x="a;b"; x=y; max-age=1; MAX-age=bad; path="x y"; secure',
                             'k=v; SameSite=nOnE; Expires=Wed, 21 Oct 2015 07:28:00 GMT; expires=bad'])
    for age in ('0', '+42', '-01', '17.2', '-7s', '0x10', '1e4', 'tomorrow', '""', '" -21 "'):
        yield from cases('set', ['a=abc; Max-age=' + age])
    for date in ('Thu, 01 Jan 1970 00:00:00 GMT', 'Sun, 06 Nov 1994 08:49:37 GMT', '2025-01-15',
                 '2025-01-15T01:23:45.678+02:00', 'Sun Nov  6 08:49:37 1994', 'no date'):
        yield from cases('set', ['a=x; Secure; expires=' + date])
    yield from cases('tags', ['*', '*,a', '"a"', 'W/"a"', 'w/"a"', 'a, "b", W/"x", W/"a"',
                              '  a  , b , c ', ',,b,', 'a, ,', 'W/', 'W/"a\nb"', '"a,b"', '"', 'W/"',
                              'a,\t \ufeffb,,', 'a,\u00a0,\u0085c', 'W/"a", a, a'])
    # Exercise every ASCII byte both in untrusted wire input and in the
    # API's token checks. Include Unicode case folding and line separators.
    for c in [chr(i) for i in range(128)] + ['é', '☕', '\u00a0', '\u2028', '\u2029', '\ufeff']:
        yield from cases('csp', ['dir' + c + 'x', 'report-to a' + c + 'z'])
        yield dict(kind='csp', value='a' + c + 'b', init=True)
    yield from cases('csp', ["default-src 'self'; SCRIPT-SRC 'nonce-one' https: ; report-to GROUP",
                             "script-src 'self'; script-src bad,other", 'script-src x; SCRIPT-SRC y; style-src a',
                             "sandbox; upgrade-insecure-requests; report-uri /a /b; custom-src x",
                             'report-to a; Report-To a b', 'report-to a b', 'report-to', 'report-to a:b',
                             "a \vtoken", 'a\tb\nc\fd\re', 'scriptSrc abc', 'bad_name x', 'a ;;; b; a 😀',
                             'report-to $group', 'abc; report-to x; a z; script-src y; c d'])


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(fields())
    assert len(rows) == 1043
    expected = reference('blood-metadata.mjs', rows)
    print(Counter(row['kind'] for row in rows))
    modules = ['runtime/' + name + '.blood' for name in
               ('field_parameters', 'field_lists', 'cookie_headers', 'cache_header', 'policy_header')]
    with generated('metadata', modules) as app:
        actual = native(app, rows)
        print(compare(rows, expected, actual), 'typed metadata cases matched Remix 3.5.0')
