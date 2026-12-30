"""Compare native joins and SQL interpolation against real SQLite results."""
import itertools

from differential import generated, native, reference, compare

SCHEMA = [
    'CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT)',
    'CREATE TABLE work(id INTEGER PRIMARY KEY, team INTEGER, label TEXT, score INTEGER)',
    'CREATE TABLE people(id INTEGER PRIMARY KEY, job INTEGER)',
    "INSERT INTO teams VALUES(1,'One'),(2,'Two'),(3,'Three'),(4,'No tasks')",
    "INSERT INTO work VALUES(1,1,'A',2),(2,1,'? ☁',5),(3,2,NULL,6),(4,NULL,'lost',3),"
    "(5,3,'It''s mine',2),(6,3,'A',9),(7,5,'extra',2)",
    'INSERT INTO people VALUES(1,1),(2,1),(3,2),(4,4),(5,6),(6,9),(7,NULL)',
]


def cases():
    for kind, cut, direction, (limit, offset), name in itertools.product(
        ['inner', 'left', 'right', 'extra', 'later', 'where', 'group', 'distinct', 'tag'],
        [0, 3, 7, 10], ['asc', 'desc'], [(20, 0), (2, 1), (0, 2)],
        ['A', '? ☁', "It's mine", 'none']
    ):
        if name != 'A' and kind not in ('where', 'tag'):
            continue
        if kind == 'tag' and (offset or direction == 'desc'):
            continue
        yield dict(kind=kind, cut=cut, direction=direction, limit=limit, offset=offset, name=name)


def check(app):
    data = dict(schema=SCHEMA, inputs=list(cases()))
    expected = reference('blood-expressions.mjs', data)
    actual = native(app, data)
    count = compare(data['inputs'], expected, actual)
    assert count == 280
    print(f'{count} SQL comparisons including nested fragments, parameter order, left and right joins, '
          'unmatched rows, grouped and distinct pages')


if __name__ == '__main__':
    with generated('expressions', ['sqlite/expressions.blood', 'sqlite/expressions_tests.blood'],
                   flags=['--sqlite'], guides=[('EXPRESSIONS.md', 1)]) as app:
        check(app)
