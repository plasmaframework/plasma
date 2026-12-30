"""Reproduce the portable Blood table from the checkout's licensed MIME data."""
from argparse import ArgumentParser
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'framework/src/mime.json'
TARGET = ROOT / 'runtime/mime_data.blood'


def render(data):
    # All delimiters are ASCII. A newline between records also makes changes
    # to the catalogue reviewable in a normal source diff.
    extensions = sorted(data['extensions'].items())
    hints = sorted(data['compressible'])
    if len(extensions) != 1239 or len(hints) != 41 or data['source'] != '@remix-run/mime 1.0.1':
        raise ValueError('Review the new catalogue and matching fixture before regenerating')
    for ext, media in extensions + [('hint', h) for h in hints]:
        if not re.fullmatch('[a-z0-9_-]+', ext) or not re.fullmatch(r'[-a-zA-Z0-9+./_]+', media):
            raise ValueError((ext, media))
    licence = '\n'.join('// ' + line if line else '//' for line in data['license'].splitlines())
    records = '\n'.join(f'{name} {media}' for name, media in extensions)
    choices = '\n'.join(hints)
    return f"""// Generated with python3 tools/mime_catalogue.py --write
// Data from {data['source']} in framework/src/mime.json
{licence}
namespace plasma

priv const MIME_TYPES: str = r#"{records}
"#

priv const COMPRESSIBLE_TYPES: str = r#"{choices}
"#
"""


def check():
    if TARGET.read_bytes() != render(json.loads(SOURCE.read_text())).encode():
        raise ValueError('MIME catalogue has changed. Review then rerun with --write.')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true')
    if parser.parse_args().write:
        TARGET.write_text(render(json.loads(SOURCE.read_text())))
    check()
