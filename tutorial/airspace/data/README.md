# Airspace observations

© ADSB.lol contributors. Flight information from [ADSB.lol](https://www.adsb.lol/).
The replay, inferred connections and recorded fleet databases are made available
under the [Open Database Licence 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Keep the credit and [licence text](LICENSE-ODbL.txt) with them. The code has a
separate MIT licence. If you share a modified database, make it available under
the same open database terms. These observations have gaps and errors. Never
use them for navigation, safety decisions or flight planning.

## Get the data

The complete generated app serves the machine-readable replay free of charge.
The same files are in this directory. Fetch them from your own server, for
example from the default local address.

```sh
base=http://127.0.0.1:8055
for file in day.json airports.json links.json LICENSE-ODbL.txt; do
  curl -fS "$base/data/$file" -o "$file"
done
for part in 0 1 2 3 4 5 6 7 8 9 10 11; do
  curl -fS "$base/data/tracks-$part.gz" -o "tracks-$part.gz"
done
```

For the static demo, set `base` to the full address of the globe without the
trailing slash, including `/globe`. The same source data is available there.

The indexes arrive in lesson two and the tracks in lesson four. From lesson six,
`GET /api/recordings` lists up to twelve local live snapshots. Fetch the original
filtered JSON with `GET /api/recordings/{id}`. Do not use `/api/live` to read
old positions. A live request can contact the upstream service.

## What was retained

The UTC day of 25 December 2026 contains 60,897,820 source observations across
35,267 trace files. The replay has 1,237,756 sampled positions, 98,082 segments
and 63,162 distinct callsigns. These are not counts of unique aeroplanes or
scheduled flights.

- Keep selected airliner models and airline-style callsigns. Drop flagged
  aircraft and callsigns that equal the registration without dashes. Remove
  raw identifiers, registration, ownership and other message fields.
- Retain valid airborne reports from above 250 to 50,000 feet and above 90
  to below 820 knots. Split at reported ground stops, changed callsigns,
  gaps beyond twelve minutes and implausible jumps. Discard fragments below
  three reports or two minutes. Sample at roughly five-minute intervals,
  retaining endpoints and observations around longer gaps.
- Distances use a spherical Earth. Codes identify the nearest scheduled-service
  airport within 55 km of a first or last report at or below 10,000 feet.
  Empty codes mean unknown. Proximity can misidentify an airport, especially
  in a city with several airfields.
- `links.json` contains 3,761 unordered airport pairs with a count per UTC day.
  These use low reports on the same source aircraft and callsign within
  12 km of each endpoint, at most 4,200 feet and 275 knots. We allow
  plausible high-altitude coverage gaps of up to eight hours between segments
  and require a trip of at least 1,050 km over one to twenty hours with
  average speed between 380 and 1,080 km/h. The globe draws a representative
  subset as raised great-circle arcs. These are inferences, never positions
  inside a gap or evidence of scheduled service.
- `airports.json` maps 4,010 IATA codes to municipality or name, country code,
  latitude and longitude. Locations come from [OurAirports](https://ourairports.com/data/),
  released to the public domain. The airfield data may change.
- `day.json` gives UTC midnight in milliseconds and counts of active segments
  at 288 five-minute ticks. Each of the twelve parts spans two hours. Its
  `bytes`, `counts`, `samples` and `last` entries give compressed bytes,
  segments, observations and the latest observation time in milliseconds
  after midnight. A segment belongs to the part containing its first fix
  and retains its entire path, even when it finishes hours later. Aircraft positions,
  altitudes, ground speeds and tracks between samples are interpolated for
  display. Live and saved snapshots use only reported positions.

## Binary format

Each part is one gzip member with a little-endian payload. Read four ASCII bytes
`PAS3`, an unsigned 32-bit record count, an unsigned 16-bit part index starting
at zero, an unsigned 16-bit total number of parts and an unsigned 32-bit sample
count `N`. Reject a file over 4 MiB at either side of decompression.

The records within a part are sorted by their original segment numbers.
Start the previous number at zero for each file. Read one byte and add it
to the previous number. A value of 255 means read the next unsigned 32-bit
number as the absolute segment number instead. This keeps links from alpha.2
valid when records move between files. The original number is the CRC32 of
the ASCII callsign modulo eight, multiplied by 100,000, plus the zero-based
record number in that bucket in source order.

All record headers precede the samples. After its segment number, each record
has a 20-byte header.
The callsign, aircraft type, first and last airport codes are zero-padded ASCII
fields of 8, 4, 3 and 3 bytes. An unsigned 16-bit count follows. The sum of
these counts must equal `N`.

The last `9 × N` bytes contain nine runs of `N` bytes each, in the same order
as the records. Runs 0 and 1 contain the low and high bytes of the time
difference, 2 and 3 the latitude difference, 4 and 5 the longitude difference.
Runs 6, 7 and 8 hold altitude, speed and heading differences. This groups small
changes together for gzip. To read sample `i`, take byte `i` of each run.
Start each field at zero at the beginning of every segment, add each difference
modulo the field width, then interpret the accumulated bits as follows.

| Field | Encoding | Conversion |
| --- | --- | --- |
| UTC time | u16 | Multiply by 2 seconds after midnight |
| Latitude | i16 | Multiply by 90 / 32767 degrees |
| Longitude | i16 | Multiply by 180 / 32767 degrees |
| Barometric altitude | u8 | Multiply by 200 feet |
| Ground speed | u8 | Multiply by 4 knots |
| Ground track | u8 | Multiply by 360 / 256 degrees clockwise from north |

The browser restores these values once in `public/parts.js`. It keeps each
flight’s samples together so seeking and drawing can read two adjacent fixes
without replaying every preceding change. Deploy the index, scripts and all
twelve files together. Older eight-part archives require their matching reader.

## Rebuild from the source archive

Download the two production parts of the
[historic release](https://github.com/adsblol/globe_history_2026/releases/tag/v2026.12.25-planes-readsb-prod-0)
and the [pinned airport list](https://raw.githubusercontent.com/davidmegginson/ourairports-data/2dcbf5ce719c477e73aaa4b1c6013bbd73fa0bc4/airports.csv).
Keep them outside the application. From the Plasma source root, use Python
3.13 or newer. The original build used Python 3.14. Gzip bytes can vary by
zlib version. The app does not need Python or the original archive.

```sh
mkdir inputs
release=v2026.12.25-planes-readsb-prod-0
url=https://github.com/adsblol/globe_history_2026/releases/download
for suffix in aa ab; do
  curl -fL "$url/$release/$release.tar.$suffix" -o "inputs/observations.tar.$suffix"
done
curl -fL https://raw.githubusercontent.com/davidmegginson/ourairports-data/2dcbf5ce719c477e73aaa4b1c6013bbd73fa0bc4/airports.csv -o inputs/airports.csv
python3 tools/prepare-airspace.py inputs --dest derived
```

The builder checks all SHA-256 digests, reads both parts as a single stream
without extracting files and checks the UTC day and inventory. Copy the
verified outputs to `tutorial/airspace/data/` and rebuild the CLI if changing
the example.

## Live data

The [ADSB.lol API](https://www.adsb.lol/docs/open-data/api) provides a
worldwide type query. This app makes a single combined request for 19
airliner types. It keeps unflagged positions no older than 60 seconds at
the source, with a valid callsign, track, ground speed, coordinates and
barometric altitude. This is an airliner sample. It cannot prove operator
identity or show every flight.

The unauthenticated allowance at the time of writing was 500 requests per
day per IP. A shared SQLite refresh window of at least 240 seconds limits
this application to 360 attempts per day in normal operation. Other users
of the same IP also consume quota. Keep one persistent `AIRSPACE_FEED_DB`
across restarts and replicas sharing the address. Upstream retry intervals
can extend the wait. Set `AIRSPACE_OFFLINE=1` to disable upstream reads.
