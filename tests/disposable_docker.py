"""Keep temporary database fixtures on a local Docker daemon."""
import os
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
