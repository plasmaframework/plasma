"""HTTP assertions used for both the app and its optional development comparison."""

import json
from http.client import HTTPConnection
from secrets import token_hex


def issue(port, path, status=200, method='GET', payload=None, headers=None):
    headers = dict(headers or {})
    if isinstance(payload, dict):
        payload = json.dumps(payload).encode()
        headers['Content-Type'] = 'application/json'
    connection = HTTPConnection('127.0.0.1', port, timeout=10)
    try:
        connection.request(method, path, payload, headers)
        response = connection.getresponse()
        data = response.read()
        assert response.status == status, (port, path, status, response.status, data[:100])
        if 'application/json' in response.headers.get('content-type', ''):
            return json.loads(data)
        return data
    finally:
        connection.close()


def main_fragment(html):
    start = html.index(b'<main id="cirrus"')
    end = html.index(b'</main>', start)
    return html[start:end]


def verify_note(port):
    day = '2011-05-21'
    get = '/api/notes?day=' + day
    record = issue(port, get)
    assert record['version'] == 0 and not record['body'], 'Use a fresh database'
    marker = token_hex(12)
    note = marker + ' · </textarea> & @@ids@@'

    def write(version, body, expected=200, method='POST', headers=None):
        return issue(
            port,
            '/api/notes',
            expected,
            method,
            {'day': day, 'body': body, 'version': version},
            headers,
        )

    try:
        write(0, '   ', 400)
        write(0, '☁' * 501, 400)
        write(0, 'invalid origin', 403, headers={'Sec-Fetch-Site': 'cross-site'})
        issue(
            port,
            '/api/notes',
            415,
            'POST',
            b'{}',
            {
                'Content-Type': 'text/plain',
                'Sec-Fetch-Site': 'same-origin',
                'Origin': f'http://127.0.0.1:{port}',
            },
        )
        issue(port, '/api/notes', 400, 'POST', b'{', {'Content-Type': 'application/json'})
        issue(port, '/api/notes?day=2023-02-29', 400)
        saved = write(0, note)
        v = saved['version']
        assert v > 0 and saved['body'] == note
        page = main_fragment(issue(port, '/?day=' + day))
        assert (marker + ' · &lt;/textarea&gt; &amp; @@ids@@').encode() in page
        write(0, marker, 409)
        assert write(v, '', method='DELETE') == record
        replacement = write(0, marker)
        assert replacement['version'] > v
        write(v, marker + ' stale', 409)
        write(v, '', 409, 'DELETE')
        assert issue(port, get) == replacement
        revision = write(replacement['version'], marker + ' revised')
        assert revision['version'] == replacement['version'] + 1
        assert write(revision['version'], '', method='DELETE') == record
        assert issue(port, get) == record
    finally:
        current = issue(port, get)
        if current['body'].startswith(marker):
            write(current['version'], '', method='DELETE')
