"""Build the slim 25 December 2026 Airspace replay. Python 3.13+, build-time only.

Use original source parts listed in tutorial/airspace/data/README.md. No extraction
or external requests. Route endpoints are proximity hints, not scheduled service.
"""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import tarfile
import zlib

# Keep the upstream materials separate from the application licence.
PARTS = {
    'observations.tar.aa': '8ac448250a35d4763e0ca0fc6982484723a0e37893e8a1ea47de4cf0609ae286',
    'observations.tar.ab': '4bec706f8461a2bbfc95bc66901992d5dff0cdf3f0f8e650cb84adac6cb88997',
}
AIRPORTS = 'ed64faa610eb4897fc6f0a2cd4b825221d78147a727b8c71f0d3c784132e9024'
EPOCH = 1798156800
TYPES = set(('A20N A21N A318 A319 A320 A321 A332 A333 A339 A343 A346 A359 A35K A388 '
             'B37M B38M B39M B712 B737 B738 B739 B744 B748 B752 B753 B762 B763 B764 '
             'B772 B773 B77L B77W B788 B789 B78X BCS1 BCS3 CRJ7 CRJ9 E170 E175 E190 '
             'E195 E75L E75S AT76 DH8D').split())
HEADER = struct.Struct('<8s4s3s3sH')
FIX = struct.Struct('<HhhBBB')
DELTA = struct.Struct('<HHHBBB')
# Keep the original eight callsign buckets for stable links. Send the records
# in UTC order instead, so a tour needs just the first two hours to begin.
ID_BUCKETS = 8
WINDOWS = 12
WINDOW_TICKS = 43_200 // WINDOWS
CALLSIGN = re.compile(r'[A-Z]{3}[0-9][A-Z0-9]{0,4}\Z')


def verify(path, digest):
    with path.open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != digest:
            raise ValueError(f'Unexpected source digest for {path}')


class Parts:
    def __init__(self, folder):
        self.remaining = iter(folder / name for name in PARTS)
        self.current = None

    def read(self, n):
        output = bytearray()
        while len(output) < n:
            if self.current is None:
                part = next(self.remaining, None)
                if part is None:
                    break
                self.current = part.open('rb')
            chunk = self.current.read(n - len(output))
            if chunk:
                output.extend(chunk)
            else:
                self.current.close()
                self.current = None
        return bytes(output)

    def close(self):
        if self.current:
            self.current.close()


def distance(a, b):
    """Great-circle distance in km. Also handles the international date line."""
    x, y = math.radians(a[0]), math.radians(b[0])
    z = math.sin((x-y)/2)**2 + math.cos(x)*math.cos(y)*math.sin(math.radians(a[1]-b[1])/2)**2
    return 12742*math.asin(min(1, math.sqrt(z)))


def airports(path):
    table, cells = {}, defaultdict(list)
    with path.open(encoding='utf-8-sig') as source:
        for row in csv.DictReader(source):
            code = row['iata_code']
            if (row['type'] not in ('large_airport', 'medium_airport', 'small_airport') or
                    row['scheduled_service'] != 'yes' or not re.fullmatch('[A-Z]{3}', code)):
                continue
            lat, lon = (round(float(row[k]), 4) for k in ('latitude_deg', 'longitude_deg'))
            data = [row['municipality'] or row['name'], row['iso_country'], lat, lon]
            table[code] = data
            cells[math.floor(lat), math.floor(lon)].append((code, (lat, lon)))
    return dict(sorted(table.items())), cells


def nearby(cells, point):
    # Leave a gap when the first or last observed point is already at altitude.
    _, lat, lon, alt, *_ = point
    if alt > 10000:
        return ''
    dx = math.ceil(0.54/max(0.01, math.cos(math.radians(lat))))
    choices = ((distance((lat, lon), loc), code)
               for y in range(math.floor(lat)-1, math.floor(lat)+2)
               for x in range(math.floor(lon)-dx, math.floor(lon)+dx+1)
               for code, loc in cells.get((y, (x+180) % 360 - 180), []))
    km, code = min(choices, default=(9999, ''))
    return code if km <= 55 else ''


def connection(record, name, track, cells, table, links):
    """Infer a city pair only from two low fixes on the same aircraft.

    Keep crossing gaps out of the samples. A stylised arc is an aggregate
    link for this day, never evidence of a position inside an ocean gap.
    """
    first, last = track[0], track[-1]
    if record:
        call, origin, takeoff, previous = record
        gap = first[0] - previous[0]
        if (name != call or gap < 0 or gap > 8*3600 or first[3] < 9000 or previous[3] < 9000
                or distance(first[1:3], previous[1:3]) > gap*0.33+5):
            record = None

    def low(point):
        if point[3] > 4200 or point[4] > 275:
            return ''
        code = nearby(cells, point)
        return code if code and distance(point[1:3], table[code][2:]) <= 12 else ''

    if not record:
        origin = low(first)
        if not origin:
            return None
        takeoff = first
    destination = low(last)
    if destination and destination != origin:
        km = distance(takeoff[1:3], last[1:3])
        hours = (last[0]-takeoff[0])/3600
        if km >= 1050 and 1 <= hours <= 20 and 380 < km/hours < 1080:
            links[tuple(sorted((origin, destination)))] += 1
        return None
    return (name, origin, takeoff, last) if last[3] >= 9000 else None


def legs(points):
    # readsb emits callsigns only on some messages. Break at ground stops,
    # changes of call sign, long coverage gaps or physically implausible jumps.
    name, fixes = '', []
    for row in points:
        t, lat, lon, alt, speed, track = row[:6]
        call = (row[8] or {}).get('flight')
        call = call.strip().upper() if isinstance(call, str) else ''
        ground = alt == 'ground'
        if fixes and (ground or (call and call != name) or t-fixes[-1][0] > 720):
            yield name, fixes
            fixes = []
        if call:
            name = call
        if ground or not CALLSIGN.fullmatch(name):
            continue
        if not (isinstance(alt, (float, int)) and speed is not None and track is not None and
                0 <= t < 86400 and -90 <= lat <= 90 and -180 <= lon <= 180 and
                250 < alt <= 50000 and 90 < speed < 820 and 0 <= track <= 360):
            continue
        if fixes:
            prev = fixes[-1]
            dt = t-prev[0]
            if dt <= 0:
                continue
            # Conservative upper bound in degrees avoids a trig call on most points.
            if ((abs(lat-prev[1])+abs(lon-prev[2]))*112 > dt*0.48+2 and
                    distance((lat, lon), prev[1:3]) > dt*0.48+2):
                yield name, fixes
                fixes = []
        fixes.append((t, lat, lon, alt, speed, track))
    if fixes:
        yield name, fixes


def sample(fixes):
    """Keep actual observations roughly every five minutes, including both ends."""
    if len(fixes) < 3 or fixes[-1][0]-fixes[0][0] < 120:
        return []
    result = [fixes[0]]
    for i, point in enumerate(fixes[1:-1], start=1):
        # Preserve the last observation before a gap and the first one after it.
        gap = point[0]-fixes[i-1][0] > 300 or fixes[i+1][0]-point[0] > 300
        if point[0]-result[-1][0] >= 300 or (
                gap and point[0]-result[-1][0] >= 4 and fixes[-1][0]-point[0] >= 4):
            result.append(point)
    if fixes[-1][0]-result[-1][0] < 4 and len(result)>1:
        result[-1] = fixes[-1]
    else:
        result.append(fixes[-1])
    return result


def pack_fix(point):
    t, lat, lon, alt, speed, heading = point
    return FIX.pack(int(t/2), round(lat*32767/90), round(lon*32767/180),
                    round(alt/200), round(speed/4), round(heading*256/360) % 256)


def pack_window(index, records):
    if not 0 < len(records) <= 50_000:
        raise ValueError('Invalid replay part size')
    headers, samples = bytearray(), bytearray()
    previous = 0
    for identity, record in sorted(records):
        delta = identity - previous
        if delta < 255:
            headers.append(delta)
        else:
            headers.extend(struct.pack('<BI', 255, identity))
        previous = identity
        headers.extend(record[:HEADER.size])
        # Keep every quantised sample. Reset all six predictors at each leg
        # and use modular differences so longitude and heading can wrap.
        prior = (0,)*6
        for point in FIX.iter_unpack(memoryview(record)[HEADER.size:]):
            t, lat, lon, alt, speed, track = (value-old for value, old in zip(point, prior))
            samples.extend(DELTA.pack(t, lat & 65535, lon & 65535, alt & 255, speed & 255, track & 255))
            prior = point
    # Keep similar bytes together for gzip, including the high bytes of
    # small changes. Every part still decodes without its neighbours.
    payload = bytearray(struct.pack('<4sIHHI', b'PAS3', len(records), index, WINDOWS, len(samples)//FIX.size))
    payload.extend(headers)
    for channel in range(FIX.size):
        payload.extend(samples[channel::FIX.size])
    compressed = gzip.compress(payload, compresslevel=9, mtime=0)
    if max(len(payload), len(compressed)) > 4_194_304:
        raise ValueError('Part exceeds portable input limit')
    return compressed


def build(source, dest):
    for name, digest in PARTS.items():
        verify(source/name, digest)
    verify(source/'airports.csv', AIRPORTS)
    table, cells = airports(source/'airports.csv')
    windows = [[] for _ in range(WINDOWS)]
    samples = [0]*WINDOWS
    last = [0]*WINDOWS
    counts = Counter()
    links = Counter()
    timeline = [0]*288
    callsigns = set()
    files = totals = endpoints = observations = 0
    terms = None
    parts = Parts(source)
    try:
        with tarfile.open(fileobj=parts, mode='r|', bufsize=1 << 20, stream=True) as archive:
            for file in archive:
                if not file.isfile():
                    continue
                if file.name == './LICENSE-ODbL.txt':
                    terms = archive.extractfile(file).read()
                if not file.name.startswith('./traces/') or not file.name.endswith('.json'):
                    continue
                raw = archive.extractfile(file).read()
                data = json.loads(gzip.decompress(raw) if raw.startswith(b'\x1f\x8b') else raw)
                files += 1
                if files % 5000 == 0:
                    print(f'{files} aircraft, {totals} samples', flush=True)
                if data['timestamp'] != EPOCH:
                    raise ValueError('Mixed UTC days')
                kind = data.get('t')
                observations += len(data['trace'])
                if kind not in TYPES or data.get('dbFlags'):
                    continue
                registration = (data.get('r') or '').replace('-', '').upper()
                link = None
                for call, track in legs(data['trace']):
                    if call == registration:
                        link = None
                        continue
                    link = connection(link, call, track, cells, table, links)
                    points = sample(track)
                    if len(points) < 2:
                        continue
                    start, end = nearby(cells, points[0]), nearby(cells, points[-1])
                    if start == end:
                        start = end = ''
                    endpoints += bool(start and end)
                    bucket = zlib.crc32(call.encode()) % ID_BUCKETS
                    if counts[bucket] >= 100_000:
                        raise ValueError('Stable segment number exhausted')
                    identity = bucket*100_000 + counts[bucket]
                    record = bytearray(HEADER.pack(call.encode(), kind.encode(), start.encode(), end.encode(), len(points)))
                    for point in points:
                        record.extend(pack_fix(point))
                    # Never split a leg that crosses a window boundary.
                    index = int(points[0][0]/2)//WINDOW_TICKS
                    windows[index].append((identity,record))
                    samples[index] += len(points)
                    last[index] = max(last[index], int(points[-1][0]/2)*2000)
                    counts[bucket] += 1
                    totals += len(points)
                    callsigns.add(call)
                    # Count the two-second encoded timestamps that clients will actually replay.
                    first_tick = (int(points[0][0]/2)+149)//150
                    last_tick = int(points[-1][0]/2)//150
                    for i in range(first_tick, min(288, last_tick+1)):
                        timeline[i] += 1
    finally:
        parts.close()
    if not terms or files != 35267 or observations != 60897820:
        raise ValueError('Archive inventory mismatch')
    dest.mkdir(parents=True, exist_ok=True)
    (dest/'LICENSE-ODbL.txt').write_bytes(terms)
    def write(name, obj):
        (dest/name).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'))+'\n', encoding='utf8')
    write('airports.json', table)
    write('links.json', [[a,b,n] for (a,b),n in sorted(links.items())])
    sizes = []
    for i, records in enumerate(windows):
        compressed = pack_window(i, records)
        (dest/f'tracks-{i}.gz').write_bytes(compressed)
        sizes.append(len(compressed))
    stats = dict(date='2026-12-25', day=EPOCH*1000, format='PAS3', parts=WINDOWS, bytes=sizes,
                 counts=list(map(len,windows)), samples=samples, last=last,
                 legs=sum(counts.values()), callsigns=len(callsigns), fixes=totals,
                 airports=len(table), paired=endpoints, links=len(links), observed=observations, timeline=timeline)
    write('day.json', stats)
    print({key: value for key, value in stats.items() if key != 'timeline'})
    print('Min/max active at five-minute ticks', min(timeline), max(timeline))


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('source', type=Path)
    args.add_argument('--dest', type=Path, default=Path('tutorial/airspace/data'))
    opt = args.parse_args()
    build(opt.source, opt.dest)
