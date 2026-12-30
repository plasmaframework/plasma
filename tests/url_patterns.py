"""Compare public URL patterns, parsing diagnostics and link generation."""
from itertools import product
from differential import compare, generated, native, reference


def cases():
    def fields(pairs):
        return [dict(name=k, value=v) for k, v in pairs]

    def row(pattern, params=None, search=(), base='', child=None):
        return dict(pattern=pattern, next=child, params=fields((params or {}).items()),
                    search=fields(search), base=base)

    for pattern in ('', '/', '/?', 'books', 'http://', 'https://*', '://:team.example',
                    'http(s)://:org.example:8000/:id', 'https://:id.example/:id', '/a(/:x)(/:x)',
                    '/a/:id*name', '/a/*pre/b/*post', 'https://*domain.org/:id', '/:π',
                    'ftp://example/a', 'HTTP://example', 'https://:443/', '/a()/b', '()',
                    '😀/:', 'a/(', '/a/(x(y)', 'x/(y))', '/()*x', '/*x(*y)', '/*x(a)*b',
                    '/a(.:lang)(.:format)', '/a(/:id)(/:kind)', r'/a\(:x\)', '/end\\',
                    '/b/:x:a', '/a/:a-:b', '/a/:a(.json)b', '/*a*b', '/:a(:b)', '/:a*/:b',
                    '/:a(:b)?bad=%FF', 'https://(:org.)example.test:88)/', '/a:/b://x',
                    '/a(.:key)?one=1&one=1&one=2&two&&x=a+b', '/a?q=%&x=%FF&v=é%20',
                    'http(s)://*.test/:x?x=1', 'https://:domain.example.com/:foo/:bar/:foo'):
        yield row(pattern)

    for proto, host, path, params in product(
            ('http', 'https', 'http(s)', ''),
            ('example.org', ':team.example.org', '(:team.)example.org', '*domain.example.org:8443', '*'),
            ('', '/:id', '/(:lang/):id(.:type)', '/albums(/:id)/edit?x=2&y',
             '/albums/:id(*more)', '/cover/*', '/album/*path?flag&v=x&v=z'),
            ({}, {'id': 'one/two', 'team': 'blue', 'domain': 'east.blue', 'type': 'jpg',
                  'lang': 'en', 'path': 'a/b.c', 'more': '.json', '*': 'café/résumé'},
             {'id': 'a.b', 'team': 'red', 'path': 'X & Y'}, {'team': 'red.blue', 'domain': 'red@blue'})):
        yield row(proto + '://' + host + path, params, [('a', 'b c'), ('a', '+'), ('v', 'z'), ('x', '1')])

    for value, path in product(('', '.', '..', 'a.b', 'a/../b', 'ok:90', '雪', '✓', 'b.c/d.jpg',
                                'A+B', 'v@1', 'a b', 'a%2eb', 'a?b', 'a#b', 'a\\b', 'a\x7fb', '\n'),
                               ('https://:x.example.test/:id', 'https://*x.example.test/:id',
                                '/files/:x', '/files/*x', '/docs(/:x)', '/:x.xml', '/*')):
        yield row(path, {'x': value, '*': value, 'id': '5'})

    for base, target in product(('https://site.test', 'https://site.test/a', 'https://site.test/a/b',
                                 'https://site.test/a/b/', 'https://site.test/a/b/c?x',
                                 'http://site.test:8090/a', 'https://other.test:443/a/b/c'),
                                ('/', '/a', 'a/', 'a/b', 'a/b/', 'a/b/c?mode=red', '/:x/post',
                                 '/a/:x', '/a/a\\:b', '/a/:x/*tail', 'https://site.test/a/b/c',
                                 'https://site.test:443/a/b/c', 'http://site.test:8090/a/b',
                                 'http(s)://other.test/a/b/c')):
        yield row(target, {'x': 'b', 'tail': 'images/é.png'}, [('q', 'a & b')], base)

    yield row('/:constructor/:__proto__/:id', {'constructor': 'A', '__proto__': 'B', 'id': 'C'})
    for source in ('/🍅:1', '/a**tail', 'x(y(', 'foo)', '/a()',
                   'https://:1234/path', 'http(s)://foo(:x-y).example.test/', '/()(', '/()/:',
                   '/*one(/x)*two', 'https://*.example.test/*/:id/*', '/:constructor/:$value/:id/:id*tail',
                   '/docs/雪/%2f?x&x=&x=1&x=2&x=1&a=%20&b=+', r'/\(\:literal\*\)/\\/\//:name',
                   '/a' + '(' * 15000 + '/:id' + ')' * 15000 + '/end'):
        yield row(source)
        yield row(source, {'id': '42'})

    for base, child in product(('project(/)', 'project((/))', 'a//', 'a(/(/))', '(/)', '/a(\\/)'),
                               ('item', '(/:id)', '//b', '/:id?', '(/x)/:id', '/item/*file')):
        yield row(base, {'id': '2', 'file': 'a'}, child=child)

    for source, base, value in product(('/a/:v', '/a/.:v', '/a/%:v', '/a/%2:v',
                                       '/a/%2\t:v', '/a/:v. ', '/a/:v#suffix', '/a/prefix\\\\:v',
                                       '/a/(:v/:missing)/next', '/a/x\\:y/:v', '/a///:v'),
                                      ('', 'https://site.test/a/current', 'file:///tmp/', 'app://site.test/a/'),
                                      ('.', '..', '2e', 'E', '...', '%2e', 'a/b', '💡')):
        yield row(source, {'v': value}, base=base)

    for base, child in product(('https://:team.org:8443/home?a=1&b', 'http://app.test',
                                '(:lang/)', '/a/', '/albums', '/album(/:id/)', '/a?key&lang=en'),
                               ('/', 'details', '/:id', '(/:id)', 'https://new.test/:id', '://:team.test/:id',
                                'http(s)://*/details?b=2&a=3', 'http://:team.test:81/(:id/):child?lang=fr')):
        yield row(base, {'team': 'blue', 'lang': 'en', 'id': '12', 'child': 'new'}, child=child)


if __name__ == '__main__':
    rows = list(cases()) + reference('blood-url-patterns.mjs', 'corpus')
    expected = reference('blood-url-patterns.mjs', rows)
    with generated('url_patterns', ['runtime/url_pattern.blood', 'runtime/url_href.blood'],
                   guides=[('URLS.md', 1)]) as app:
        print(compare(rows, expected, native(app, rows)), 'URL pattern observations matched')
