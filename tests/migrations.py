"""Compare a generated --sqlite app with the pinned Remix migration runner."""

from contextlib import closing
from datetime import UTC, datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-migrations.mjs'
DEFAULT = 'data_table_migrations'


def migration(key, name, up, down=None):
    return dict(id=key, name=name, up=up, down=down)


CREATE = migration('001', "notés_d'Ada", 'CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT UNIQUE);',
                   'DROP TABLE notes')
INSERT = migration('002', 'seed', """-- data-table/transaction: required
INSERT INTO notes VALUES(1, 'a; ☁'); /* ; */ INSERT INTO notes VALUES(2, 'b');""",
                   'DELETE FROM notes WHERE id IN (1, 2);')
EMPTY = migration('003', 'blank', ' \n  ', '')
ENTRIES = [EMPTY, CREATE, INSERT]
EXTRA = migration('004', 'late', 'INSERT INTO notes VALUES(3, \'retry\')', 'DELETE FROM notes WHERE id=3')
CUSTOM = 'main.Review_History'


def cases(call):
    # The journal must not appear on disk until the first valid write.
    call('status')
    call('up', dry=True)
    call('down', dry=True)
    call('up', step=0, fail='positive')
    call('up', step=1, to='001', fail='step')
    call('up', to='004', fail='unknown migration target')
    call('up', [CREATE, CREATE], fail='duplicate migration')
    call('up', to="001_notés_d'Ada")
    call('status')
    call('up', step=1, dry=True)
    call('up')
    call('up')
    applied = call('status')
    assert [row['batch'] for row in applied] == [1, 2, 2]
    assert applied[1]['checksum'] == sha256(INSERT['up'].encode()).hexdigest()

    drift = [CREATE, INSERT | {'up': INSERT['up'] + '\n'}, EMPTY]
    assert call('status', drift)[1]['status'] == 'drifted'
    call('up', drift, fail='drift|changed')
    call('down', drift, step=1, fail='drift|changed')
    assert call('status', [CREATE, EMPTY])[1]['status'] == 'missing'
    call('up', [CREATE, EMPTY], fail='missing')
    call('down', [CREATE, INSERT | {'down': None}, EMPTY], fail='no down script')
    assert call('status') == applied
    call('down', to='002_seed', dry=True)
    call('down', [EMPTY], step=1)
    call('down', to='002')
    call('status')
    call('up', step=1)
    call('down', to='001')
    call('down')
    call('status')

    # Earlier steps commit separately. The failed step must leave no
    # transient table, partial data, or journal row in its own transaction.
    broken = EXTRA | {'up': """CREATE TABLE transient(id INTEGER);
        INSERT INTO notes VALUES(3, 'lost'); INSERT INTO notes VALUES(4, 'b');"""}
    call('up', [broken] + ENTRIES, fail='constraint failed')
    assert call('status', ENTRIES + [EXTRA])[-1]['status'] == 'pending'
    call('up', ENTRIES + [EXTRA])
    undo = EXTRA | {'down': 'DELETE FROM notes WHERE id=3; DROP TABLE absent;'}
    call('down', ENTRIES + [undo], step=1, fail='no such table|not found')
    assert call('status', ENTRIES + [EXTRA])[-1]['status'] == 'applied'
    call('down', ENTRIES + [EXTRA], step=1)
    call('down')
    call('up', [migration('001', 'two', '-- data-table/transaction: required\n-- data-table/transaction: auto\n')], fail='transaction directive')

    # A custom journal is independent of the existing empty default.
    # Only a whole-line directive is significant. A comment may describe
    # a policy or quote an old spelling without activating it.
    annotated = [CREATE | {'up': '-- data-table/transaction: required (schema changes)\r\n'
                                 '-- dAta-taBle/Transaction : AUTO \r\n' + CREATE['up']}]
    call('up', annotated)
    assert call('status', annotated)[0]['status'] == 'applied'
    call('down', annotated)
    quoted = [CREATE | {'up': '-- data-table/transaction: none would be unsafe\n'
                             '-- data-table/transaction: unrecognised\n' + CREATE['up']}]
    call('up', quoted)
    call('down', quoted)
    call('up', [CREATE | {'up': '--data-table/transaction:auto\r\n'
                                '-- DATA-TABLE/TRANSACTION: REQUIRED\n' + CREATE['up']}], fail='transaction directive')

    call('status', journal=CUSTOM)
    call('up', journal=CUSTOM, to='002', dry=True)
    call('up', journal=CUSTOM, to='002')
    call('status', journal='Review_History')
    call('status')
    call('down', journal=CUSTOM, step=1)
    call('down', journal=CUSTOM)
    call('status', journal=CUSTOM)


def snapshot(folder, expected_stamps, journal):
    with closing(sqlite3.connect(folder / 'fixture.sqlite')) as db:
        assert db.execute('PRAGMA quick_check').fetchall() == [('ok',)]
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        tables = sorted(row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'"))
        assert set(tables) <= {DEFAULT, 'Review_History', 'notes'}, tables
        state = {}
        for table in tables:
            columns = db.execute(f'PRAGMA table_info("{table}")').fetchall()
            records = db.execute(f'SELECT * FROM "{table}" ORDER BY id').fetchall()
            if table != 'notes':
                for row in records:
                    stamp = datetime.strptime(row[-1], '%Y-%m-%d %H:%M:%S').replace(tzinfo=UTC)
                    if table == journal and expected_stamps is not None:
                        assert expected_stamps.pop(row[0]) == stamp
                    assert re.fullmatch('[a-f0-9]{64}', row[2]) and row[3] > 0
                records = [row[:-1] for row in records]
            state[table] = columns, records
        assert not expected_stamps
        return state


def normalise(result, action, stamps):
    if 'error' in result:
        assert result['error']
        return 'failed'
    rows = result if action == 'status' else result['applied'] + result['reverted']
    for row in rows:
        if action == 'status' and row['status'] != 'pending':
            stamp = datetime.fromisoformat(row.pop('appliedAt'))
            stamps[row['id']] = stamp.astimezone(UTC) if stamp.tzinfo else stamp.replace(tzinfo=UTC)
        else:
            # Native Option.None encodes as null. JavaScript omits the field.
            for key in ['appliedAt', 'batch', 'checksum']:
                assert row.pop(key, None) is None
    return result


def check_timezones(root, reference, native):
    # Use the same journal for all four status reads. Pin both seasons away
    # from clock changes so the expected instants do not depend on today's date.
    folder = root / 'timezones'
    folder.mkdir()
    (folder / '.migration-test').touch()
    path = folder / 'fixture.sqlite'
    samples = [
        (CREATE, '2026-01-15 00:30:00', '2026-01-14T13:30:00.000Z'),
        (INSERT, '2026-07-15 00:30:00', '2026-07-14T14:30:00.000Z'),
    ]

    def run(peer, action, zone):
        command, env = peer
        data = json.dumps(dict(entries=[entry for entry, _, _ in samples], action=action,
                               journal=DEFAULT, dry=False, to=None, step=None))
        return json.loads(subprocess.check_output([*command, data], cwd=folder, timeout=20,
                                                  env=dict(env, TZ=zone)))

    result = run(native, 'up', 'UTC')
    assert result['sql'] == [entry['up'] for entry, _, _ in samples]
    with closing(sqlite3.connect(path)) as db:
        for entry, stamp, _ in samples:
            changed = db.execute('UPDATE data_table_migrations SET applied_at=? WHERE id=?',
                                 (stamp, entry['id']))
            assert changed.rowcount == 1
        db.commit()
    before = path.read_bytes()
    for zone in ['UTC', 'Australia/Sydney']:
        for peer, converts_dates in [(native, False), (reference, True)]:
            rows = run(peer, 'status', zone)
            assert path.read_bytes() == before
            for row, (entry, stamp, sydney) in zip(rows, samples, strict=True):
                expected = stamp
                if converts_dates:
                    expected = sydney if zone == 'Australia/Sydney' else stamp.replace(' ', 'T') + '.000Z'
                assert row == dict(id=entry['id'], name=entry['name'], status='applied', batch=1,
                                   checksum=sha256(entry['up'].encode()).hexdigest(), appliedAt=expected), (zone, row)
        assert run(native, 'local', zone) == run(reference, 'status', zone)
    # Transitions include a repeated hour, a missing hour and a half-hour change.
    for zone, wall in [('Australia/Sydney', '2026-04-05 02:30:00'),
                       ('Australia/Sydney', '2026-10-04 02:30:00'),
                       ('Australia/Lord_Howe', '2026-10-04 02:15:00'),
                       ('America/New_York', '2026-11-01 01:45:00'),
                       ('America/New_York', '2026-03-08 02:45:00'),
                       ('Asia/Kathmandu', '2026-03-08 02:45:00')]:
        with closing(sqlite3.connect(path)) as db, db:
            db.execute('UPDATE data_table_migrations SET applied_at=? WHERE id=?', (wall, CREATE['id']))
        before = path.read_bytes()
        observed = run(native, 'local', zone)
        expected = run(reference, 'status', zone)
        assert observed == expected, (zone, wall, observed, expected)
        assert path.read_bytes() == before
    print('Journal text and interpreted times across five zones, including repeated and missing times.')


def check_registry_and_reset(root, reference, native):
    folders = [root / ('reset-' + name) for name in ('remix', 'plasma')]
    for directory in folders:
        directory.mkdir()
        (directory / '.migration-test').touch()

    def invoke(directory, peer, data):
        command, env = peer
        return json.loads(subprocess.check_output([*command, json.dumps(data)], cwd=directory, env=env, timeout=30))

    def paired(action, entries=ENTRIES, *, journal=DEFAULT, fail=None, dry=False):
        data = dict(action=action, entries=entries, journal=journal, dry=dry, step=None, to=None)
        results = []
        for directory, peer in zip(folders, (reference, native), strict=True):
            result = invoke(directory, peer, data)
            if fail:
                assert re.search(fail, result.get('error', ''), re.I), (action, result)
                result = 'error'
            else:
                assert not isinstance(result, dict) or 'error' not in result, (action, result)
            if action in ('up', 'unwrapped') and not fail:
                result = normalise(result, 'up', None)
            results.append((result, snapshot(directory, None, journal)))
        assert results[0] == results[1], (action, results)
        return results[0]

    labels = ['1_one', '000_ leading spaces ', '01_🚆_trains', '123__', '42_é',
              '9' * 64 + '_x', '9' * 65 + '_x', '', '_no_id', '1_', 'x_a', '1.0_a',
              '１２_a', '01_a\nb', '01_a\u2028b', '01_a\u2029b', '01_a\r\n']
    parsed, _ = paired('parse', [migration(str(i), name, '') for i, name in enumerate(labels)])
    assert all(parsed[:6]) and not any(parsed[6:])
    ids = ['10', '2', '31', '001', '01', '1', '11', '02', '09', '0']
    recorded, _ = paired('registry', [migration(key, 'label', '') for key in ids])
    assert recorded == [key + '=label' for key in sorted(ids)]
    paired('registry', [CREATE, CREATE], fail='duplicate migration')
    result, state = paired('seed', journal='Review_History')
    assert result is True and state['notes'][1][-1] == (41, 'after migration')
    assert 'Review_History' in state and DEFAULT not in state
    assert paired('transaction') == (True, state)
    result, state = paired('reset', [CREATE])
    assert result is True and state['notes'][1] == [] and len(state[DEFAULT][1]) == 1
    _, state = paired('seed-error', fail='seed failed')
    assert state['notes'][1][-1] == (41, 'after migration')
    assert paired('wipe') == (True, {})
    broken = migration('004', 'broken', "INSERT INTO notes VALUES(3,'third'); DROP TABLE absent;")
    _, state = paired('reset', [CREATE, broken], fail='absent|failed|execution')
    assert state['notes'][1] == [] and len(state[DEFAULT][1]) == 1
    marked = broken | {'up': '-- data-table/transaction: none\n' + broken['up']}
    assert paired('unwrapped', [CREATE, marked], dry=True)[1] == state
    _, state = paired('unwrapped', [CREATE, marked], fail='absent|failed|execution')
    assert state['notes'][1] == [(3, 'third')] and len(state[DEFAULT][1]) == 1
    assert paired('wipe') == (True, {})
    paired('up', [CREATE])
    path = folders[1] / 'fixture.sqlite'
    original = path.read_bytes()
    assert invoke(folders[1], native, dict(action='replace', entries=[], journal=DEFAULT, dry=False,
                                           step=None, to=None)) is True
    assert path.read_bytes() == b'outside' and (folders[1] / 'original.sqlite').read_bytes() == original
    print('17 directory names, registry order, duplication, 2 wipe cycles, seed, failure, partial SQL and replacement.')


def compare(root, binary):
    # Two independent copies and a third file passed back and forth
    # between the drivers after every operation.
    peers = [
        (['node', ORACLE], dict(os.environ, TZ='UTC')),
        ([binary], dict(os.environ, PATH='', TZ='UTC')),
    ]
    folders = [root / label for label in ('remix', 'native', 'shared')]
    for folder in folders:
        folder.mkdir()
        (folder / '.migration-test').touch()
    count = failures = 0

    def call(action, entries=ENTRIES, *, journal=DEFAULT, dry=False, to=None, step=None, fail=None):
        nonlocal count, failures
        count += 1
        failures += int(fail is not None)
        data = json.dumps(dict(entries=entries, action=action, journal=journal, dry=dry, to=to, step=step))
        results = []
        for folder, (command, env) in zip(folders, [*peers, peers[count % 2]], strict=True):
            raw = json.loads(subprocess.check_output([*command, data], cwd=folder, timeout=20, env=env))
            if fail:
                assert re.search(fail, raw.get('error', ''), re.I), (count, action, folder.name, raw)
            else:
                assert 'error' not in raw, (count, action, folder.name, raw)
            stamps = {} if action == 'status' else None
            result = normalise(raw, action, stamps)
            disk = snapshot(folder, stamps, journal.removeprefix('main.'))
            results.append((result, disk))
        assert results[0] == results[1] == results[2], (count, action, results)
        if count < 8:
            assert not results[0][1], results
        return results[0][0]

    cases(call)
    assert (count, failures) == (50, 12), (count, failures)
    print(f'{count} migration calls with {failures} refusals, including shared-file handovers')
    check_timezones(root, *peers)
    check_registry_and_reset(root, *peers)


def build(folder):
    subprocess.run([CLI, 'new', 'journal', '--sqlite'], cwd=folder, check=True)
    app = folder / 'journal'
    for source in (ROOT / 'sqlite').glob('*.blood'):
        assert (app / 'sqlite' / source.name).read_bytes() == source.read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'MIGRATIONS.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/migrations.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-migrations-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
