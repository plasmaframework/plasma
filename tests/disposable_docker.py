"""Keep temporary database fixtures on a local Docker daemon."""
import os
import re
import subprocess


def require_local_docker():
    host = os.environ.get('DOCKER_HOST')
    if os.environ.get('DOCKER_CONTEXT') or not host:
        host = subprocess.check_output(
            ['docker', 'context', 'inspect', '--format', '{{ (index .Endpoints "docker").Host }}'],
            text=True, timeout=10,
        ).strip()
    if not host.startswith(('unix:///', 'npipe:////./pipe/', 'npipe://./pipe/')):
        raise RuntimeError('Database fixtures require a local Docker socket')


def fixture_image(engine, default):
    """Permit a developer-selected immutable local build, with the same runtime version checks."""
    require_local_docker()
    key = f'PLASMA_{engine.upper()}_FIXTURE_IMAGE'
    if key not in os.environ:
        return default
    image = os.environ[key]
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', image):
        raise ValueError(f'{key} must be a complete local sha256 image ID')
    print(f'{engine} fixture uses {image}', flush=True)
    return image
