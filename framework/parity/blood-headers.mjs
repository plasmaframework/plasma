// Test inputs cross the process boundary as JSON. No production dependency.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parse, stringify } from 'remix/headers/raw-headers'
import { ContentRange } from 'remix/headers/content-range'
import { Range } from 'remix/headers/range'
import { IfRange } from 'remix/headers/if-range'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const cases = JSON.parse(readFileSync(0, 'utf8'))
function observe({kind, value, size}) {
  switch (kind) {
    case 'raw': {
      const headers = parse(value)
      return {text: stringify(headers), names: [...new Set(headers.keys())],
        cookie: headers.get('Cookie'), cookies: headers.getSetCookie(), field: headers.get('X-Field')}
    }
    case 'range': {
      const range = new Range(value)
      const bounds = ({start, end}) => ({start: start ?? null, end: end ?? null})
      const result = {text: String(range), unit: range.unit, members: range.ranges.map(bounds),
        satisfied: range.canSatisfy(size), normal: range.normalize(size)}
      if (range.ranges.length) range.ranges[0].start = 4
      range.ranges.push({start: 1}, {end: 0})
      return {...result, changed: String(range), updated: range.normalize(5)}
    }
    case 'if-range': {
      const field = new IfRange(value)
      const outcomes = [{}, {etag: value}, {etag: '"A"'}, {lastModified: -1},
        {lastModified: new Date(0)}, {lastModified: 999}, {lastModified: 1000}].map(r => field.matches(r))
      field.value = String(IfRange.from(new Date(999)))
      return {outcomes, date: String(field), matches: field.matches({lastModified: 0})}
    }
    case 'content': {
      const field = ContentRange.from(value)
      const result = {text: String(field), unit: field.unit, start: field.start, end: field.end,
        length: typeof field.size === 'number' ? field.size : null, unknown: field.size === '*'}
      field.end = 0
      const first = String(field)
      field.start = 1
      const reversed = String(field)
      field.size = '*'
      field.end = 1
      return {...result, first, reversed, changed: String(field)}
    }
    default: throw Error('Unknown field ' + kind)
  }
}
process.stdout.write(JSON.stringify(cases.map(observe)))
