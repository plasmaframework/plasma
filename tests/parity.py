"""Check the Blood comparison register against the locked public inventory."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PARITY = ROOT / 'framework/parity'
REGISTER = ROOT / 'COMPATIBILITY.md'
INVENTORY = '03d78855dbfd9e34137e87d35c4bba7476d5644617b3073d56c0bd6216902755'
GUIDES = 'd5b122e4a539e1f329a6751efd72a1b6cc812330ad24ffb503ae9646270265d0'
STATES = ('Open', 'Partial', 'Different', 'Verified')


def inventory(installed=False):
    raw = (PARITY / 'inventory.json').read_bytes()
    assert sha256(raw).hexdigest() == INVENTORY, 'Review the new public names and exports'
    spec = json.loads(raw)
    assert spec['versions'] == {'remix': '3.5.0', '@remix-run/ui': '0.16.0'}
    entries, guides = spec['entries'], spec['guides']
    assert len(entries) == 131 and sum(len(v or []) for v in entries.values()) == 1230
    assert len(set(guides)) == len(guides) == 15
    if installed:
        modules = PARITY / 'node_modules'
        paths = set()
        for name, version in spec['versions'].items():
            pkg = json.loads((modules / name / 'package.json').read_text())
            assert (pkg['name'], pkg['version']) == (name, version)
            paths.update(name + key[1:] for key in pkg['exports'])
        assert paths == set(entries), paths ^ set(entries)
        source = modules / 'remix/guides'
        assert {p.name for p in source.glob('*.md')} == set(guides)
        chapters = [(source / name).read_bytes() for name in guides]
        assert sha256(b''.join(chapters)).hexdigest() == GUIDES, 'Review the changed guides'
        assert sum(len(re.findall(rb'^#{2,3} ', b, re.M)) for b in chapters) == 156
    return entries, guides


def read_register(text, entries, guides):
    rows = {}
    for line in text.splitlines():
        if not line.startswith('| `'):
            continue
        name, state, tests, scope, gap = (c.strip() for c in line[1:-1].split('|'))
        assert line.endswith('|') and name.endswith('`'), line
        key = name[1:-1]
        assert key not in rows, f'Duplicate row for {key}'
        assert state in STATES, (key, state)
        assert scope and gap and (gap == '—') == (state == 'Verified'), (key, gap)
        drivers = []
        if state == 'Open':
            assert tests == scope == '—', key
        else:
            assert scope != '—' and tests != '—', key
            for link in tests.split(', '):
                match = re.fullmatch(r'\[([a-z0-9_]+)\]\(tests/\1\.py\)', link)
                assert match, (key, link)
                test = ROOT / 'tests' / (match[1] + '.py')
                assert test.stem != 'parity' and test.is_file() and test.read_bytes().strip(), (key, test)
                drivers.append(test.stem)
        rows[key] = state, tuple(drivers)
    expected = set(entries) | set(guides)
    assert set(rows) == expected, f'Missing or unexpected entries: {sorted(set(rows) ^ expected)}'
    return rows


def audit(text, entries, guides):
    return {name: state for name, (state, _) in read_register(text, entries, guides).items()}


def outstanding(rows):
    return [f'{state} · {key}' for key, state in rows.items() if state != 'Verified']


def main():
    if not __debug__:
        raise SystemExit('Use normal Python without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--installed', action='store_true', help='also check installed packages and guide content')
    parser.add_argument('--strict', action='store_true', help='fail unless every row is verified')
    args = parser.parse_args()
    entries, guides = inventory(args.installed)
    rows = audit(REGISTER.read_text(), entries, guides)
    for label, group in [('Public paths', entries), ('Guide workflows', guides)]:
        counts = Counter(rows[key] for key in group)
        print(label, len(group), '·', ', '.join(f'{counts[s]} {s.lower()}' for s in STATES))
    if args.strict and (pending := outstanding(rows)):
        raise SystemExit('\n'.join([*pending, 'Outstanding Blood comparisons remain']))


if __name__ == '__main__':
    main()
