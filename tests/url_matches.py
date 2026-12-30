"""Compare native URL selection, all parameter spans, ties and failures."""
from itertools import product
from differential import compare, generated, native, reference


def cases():
    yield from reference('blood-url-matches.mjs', 'corpus')
    for patterns, targets in [
        (['/*path', '/:name', '/:name', '/item?sort', '/ITEM?sort=asc',
          'https://:team.test/:item', 'https://a.test/ITEM?sort=asc', '/item(/:part)'],
         ['/item?sort=asc', '/ITEM?sort=desc', '/item/a', 'https://b.test/x',
          'http://site/x', '/%FF', 'ftp://a.test/item', 'ws://a.test/item']),
        (['https://:org.test/:id(/:file)?flag=ok', '/asset/:name.:ext', '/*tail',
          '/:id/:id(/*tail)', 'http(s)://*labels.test:443/*', '/:constructor/:toString'],
         ['https://bücher.test/☃?flag=ok#view', '/ASSET/test%2Epdf.jpg', '/hello%2Fworld/a%20b',
          '/one/two/three/four', 'https://a.b.test/path', '/one/two']),
        (['/one', '/one?x', '/one?x=1', '/one?x=1&x=2', '/one?x&y', '/one?x=1&y',
          '/one?x=1&x=1', '/one?x=&x=3', '/one?x=a+b', '/one?x=%FF'],
         ['/one' + q for q in ['', '?', '?x=', '?x&y', '?x=1', '?x=2&x=1&y=1', '?x=3',
                                  '?x=a%20b', '?x=a+b', '?x=%ff', '?y=1&x=1#f']]),
        (['/*', '/:x', '/:a.:b', '/:a(.:b)', '/*x.:ext', '/*x(.:ext)', '/:x/*rest', '/:x(/:y)', '/'],
         ['', '.', '..', '//b.test/y', '/hi.☃', '/%2F', '/😀%2Eé', '/é.a.b', '/a..', '/a/', '/a/b',
          '/a//b', '/x.%2F', '/a.b%2Ec', '/%00', '/one/two/../three', '/a?x=4#hi']),
    ]:
        for target, fold in product(targets, (True, False)):
            yield dict(patterns=patterns, input=target, base='https://a.test/', fold=fold)

    ambiguous = [['/(*a/)*tail', '/(*a.)*b', '/(:a.)*b', '/(:a/):b', '/*a/*b/*c', '/(*a/)x/*b',
                  '/(*a/*b/):end', '/x(/:a)(.:b)', '/x/*x(.:y)', '/x/(a/)*tail', '/(x/)*tail'],
                 ['/X', '/x', '/x(/)', '/x(/:id)', '/x/*', '/x/:a.(:b)', '/x/:a(.:b)',
                  '/x/(*name.)jpg', '/x/*a.(:b)', '/x/*a/x/*b', '/x/(y/)z'],
                 ['/files/*rest', '/files/:id', '/files/(:id.)jpg', '/files/*stem.:ext',
                  '/files/(*stem.)jpg', '/files/(:lang/)*rest', '/files/:id/*tail']]
    for group, target, fold in product(ambiguous, [
            '', 'x', 'x/', 'x/z', 'x/y/z', 'x/y/z/', 'x//z', 'x/x//x/z', 'x/x/y/x/z', 'x/x/x/x',
            'x/a.b.c.d', 'x/.jpg', 'x/1.a.jpg', 'x/💡.jpg', 'x/%2F%2E.a.jpg', 'x/é.ac.png',
            'x/%.jpg', 'x/hi.%00', 'x/A', 'x/a+b,c', 'x/hello/world/a.b.jpg', 'x/a%252Eb',
            'x/%C3%A9%2Fa.ü', 'x/ß', 'x/İ.A', 'x/ΞΣ', 'x/Σ', 'x/AΣA', 'x/áΣ', 'x/AΣ́', 'x/AΣ́B', 'x/ſ.jpg'], (False, True)):
        path = target.replace('x/', 'files/', 1) if group == ambiguous[-1] else target
        yield dict(patterns=group, input='http://site.test/' + path, fold=fold)
    authority = ['/*', '/:id', 'https://*/:id', 'http(s)://*domain.test/:id', '://:org.test/:id',
                 'https://(:lang.):org.test:443/:id', 'https://a.test/:id', 'https://:org.test/:org',
                 'http://:org.test:80/:id', 'https://:org.test:80/:id', 'https://a.test:8080/:id',
                 '://*name.a.test/:id', '://*:8080/:id', '://:left.:middle.:right/:id', '://*.test/:id',
                 'http(s)://*labels.test:443/*', 'https://bücher.test/:id', 'https://xn--bcher-kva.test/:id',
                 'https://%61.test/:id', 'https://a%2Etest/:id', 'https://:org(.test)/:id']
    for scheme, host, port in product(('https', 'http'),
                                      ('a.test', 'A.TEST', 'b.a.test', 'example.b.a.test', 'test',
                                       'bücher.test', 'xn--bcher-kva.test', '💡.test', '127.0.0.1', '[::1]'),
                                      ('', ':80', ':443', ':8080')):
        yield dict(patterns=authority, input=f'{scheme}://{host}{port}/Item')
    for source, single in [('/(', 1), ('雪', 3), ('/x?flag', 7), (r'/\x', 2), ('/', 0)]:
        yield dict(patterns=[source], input='https://site.test/', single=single)
    for path in ('a', 'abcd', '雪'):
        yield dict(patterns=['/a', '/(', 'abcd', '雪', '/'], total=6, input='https://site.test/' + path)
    for target, base in [('/relative', ''), ('/relative', 'bad'), ('https://[', ''), ('', ''), ('/a', 'http://')]:
        yield dict(patterns=['/'], input=target, base=base)
    for pattern, work, path in product(['/x', '/', '/:id', '/*rest', '/x/:id'], [0, 1, 2, 3, 4, 5, 6, 8, 12, 100],
                                       ['', 'x', 'y', 'x/3', 'a.b', 'a/b', 'x/', 'longpath', '%61b', '💡', '%FF']):
        yield dict(patterns=[pattern], input='https://site.test/' + path, work=work)


if __name__ == '__main__':
    defaults = dict(fold=False, base='', single=65536, total=16777216, work=1000000)
    rows = [defaults | row for row in cases()]
    expected = reference('blood-url-matches.mjs', rows)
    with generated('url_matches', ['runtime/url_match.blood', 'runtime/url_program.blood']) as app:
        observed = native(app, rows)
        print(compare(rows, expected, observed), 'URL lookups and', sum(
            len(hits) ** 2 for _, _, hits in expected if isinstance(hits, list)), 'pairwise comparisons matched')
