"""Verify the observations and seed a disposable reference database with system SQLite."""

import csv
import gzip
import math
import os
import sqlite3
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

DATA = Path(__file__).resolve().parents[1] / 'data'
START, END = date(2006, 1, 1), date(2025, 12, 31)
DAYS = (END - START).days + 1
FIELDS = ['day', 'low', 'high', 'rain']


def validate(rows):
    """Reject incomplete or misaligned dates, missing values and invalid units."""
    count = 0
    for count, (day, low, high, rain) in enumerate(rows, 1):
        expected = (START + timedelta(days=count - 1)).isoformat()
        if day != expected or count > DAYS:
            raise ValueError(f'Expected consecutive dates through {END}, got {day} at row {count}')
        if any(value is None or isinstance(value, bool) for value in (low, high, rain)):
            raise ValueError(f'Missing or invalid value for {day}')
        low, high, rain = map(float, (low, high, rain))
        if not (-100 <= low <= high <= 70 and math.isfinite(rain) and rain >= 0):
            raise ValueError(f'Invalid temperature or rainfall for {day}')
        yield day, low, high, rain
    if count != DAYS:
        raise ValueError(f'Expected {DAYS} days, got {count}')


def read_history(source):
    with gzip.open(source, 'rt', encoding='ascii', newline='') as file:
        rows = csv.reader(file, strict=True)
        if next(rows, []) != FIELDS:
            raise ValueError('Unexpected history columns')
        yield from validate(rows)


def seed(target, source=DATA / 'history.csv.gz'):
    if str(target) == ':memory:' or str(target).startswith('file:'):
        raise ValueError('Use a new SQLite file path')
    target = target.absolute()
    for suffix in ('', '-shm', '-wal', '-journal'):
        path = Path(str(target) + suffix)
        if os.path.lexists(path):
            raise FileExistsError(f'Refusing to overwrite {path}')
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as temp:
        db = Path(temp) / 'weather.sqlite'
        with closing(sqlite3.connect(db)) as conn, conn:
            if conn.execute('PRAGMA journal_mode=WAL').fetchone() != ('wal',):
                raise RuntimeError('SQLite WAL mode unavailable')
            conn.executescript("""
                PRAGMA foreign_keys=ON;
                CREATE TABLE weather (
                    day TEXT PRIMARY KEY NOT NULL,
                    low REAL NOT NULL,
                    high REAL NOT NULL CHECK(high >= low),
                    rain REAL NOT NULL CHECK(rain >= 0)
                );
                CREATE TABLE notes (
                    day TEXT PRIMARY KEY NOT NULL REFERENCES weather(day),
                    body TEXT NOT NULL,
                    version INTEGER NOT NULL
                );
            """)
            conn.executemany('INSERT INTO weather VALUES (?,?,?,?)', read_history(source))
            if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise RuntimeError('SQLite integrity check failed')
        # Close the last WAL connection before publishing a complete database.
        # link() fails if another creator has already claimed this destination.
        db.chmod(0o600)
        os.link(db, target)
