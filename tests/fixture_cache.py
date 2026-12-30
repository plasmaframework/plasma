"""Isolate Blood compiler workspaces for a batch of disposable projects."""
from contextlib import contextmanager
import os
from pathlib import Path
from tempfile import TemporaryDirectory


def cache_root(env):
    if env.get('BLOOD_CACHE_DIR'):
        return Path(env['BLOOD_CACHE_DIR'])
    xdg = Path(env.get('XDG_CACHE_HOME', ''))
    return (xdg if xdg.is_absolute() else Path.home() / '.cache') / 'blood'


def packages(env):
    return env.get('BLOOD_PKG_CACHE') or str(cache_root(env) / 'v1/pkgs')


@contextmanager
def compiler_batch():
    # Blood rejects a cache under a checkout, including an otherwise
    # disposable parent of TMPDIR. Own just one new directory beneath
    # the configured cache root. Never traverse existing workspace slots.
    root = cache_root(os.environ)
    root.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='plasma-replay-', dir=root) as session:
        yield Path(session)


@contextmanager
def workspace(batch, prefix='plasma-check-'):
    # Only object files need to live across projects. Use an explicit
    # object cache when configured and always reuse the package cache.
    with TemporaryDirectory(dir=batch) as cache, TemporaryDirectory(prefix=prefix) as temp:
        env = dict(os.environ, BLOOD_PKG_CACHE=packages(os.environ), BLOOD_CACHE_DIR=cache,
                   TMPDIR=temp, TMP=temp, TEMP=temp)
        env.pop('BLOOD_DB', None)
        if not env.get('BLOOD_OBJ_CACHE'):
            env['BLOOD_OBJ_CACHE'] = str(batch / 'objects')
        yield Path(temp), env
