"""A source index or a test outside this checkout cannot close a Blood comparison."""
import unittest

from parity import audit, inventory, outstanding, REGISTER


class Register(unittest.TestCase):
    def test_current(self):
        self.assertEqual(len(audit(REGISTER.read_text(), *inventory())), 146)

    def test_strict_report(self):
        self.assertEqual(outstanding({'x': 'Verified'}), [])
        self.assertEqual(outstanding({'x': 'Verified', 'y': 'Different', 'z': 'Open', 'guide.md': 'Partial'}),
                         ['Different · y', 'Open · z', 'Partial · guide.md'])

    def test_integrity(self):
        valid = '| `x` | Partial | [files](tests/files.py) | Ranges | Compression |'
        self.assertEqual(audit(valid, ['x'], []), {'x': 'Partial'})
        for bad in ('', valid + '\n' + valid, valid.replace('`x`', '`y`'),
                    valid.replace('Partial', 'Verified'), valid.replace('Partial', 'Open'),
                    valid.replace('Compression', '—'), valid.replace('Ranges', '—'),
                    valid.replace('tests/files.py', '../framework/tests/files.rs'),
                    valid.replace('files', 'missing_fixture'), valid.replace('files', 'parity')):
            with self.subTest(bad=bad), self.assertRaises(AssertionError):
                audit(bad, ['x'], [])


if __name__ == '__main__':
    unittest.main()
