// Compare values at the Remix request context, independent of route matching.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'

assert.equal(JSON.parse(readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const router = createRouter()
const keys = ['', 'q', 'a', 'b', 'a b', 'a+b', 'a&b', '☁', '𐀀', '�', '%', 'day', 'Q', 'late', 'absent']
router.get('/lookup', ctx => Response.json(keys.map(k => ctx.url.searchParams.get(k))))
const inputs = [
  '', '&&', '=', '&=first&=second&', 'q=first&q=second', 'q&q=second', 'a=one=two&b=3', 'q=%2B+%20',
  'q=%zz%&Q=big', 'q=%a', '%71=escaped&q=plain', 'a+b=name&a%2Bb=raw', 'a%26b=one%26two%3Dthree',
  'b=1&&q=&q=2', '%E2%98%81=%F0%90%80%80', '%F0%90%80%80=☁', 'q=%00%0D%0A',
  'q=%ff%fe%80', '%e0%a0=truncated', 'q=%f0%80%80%80', 'q=%ed%a0%80', 'q=%EF%BB%BFbom',
  '%25=percent&%=second', 'q=?b=2#q=3', 'q=literal+space%21&day=2024-02-29',
  'q=☁&%71=shadow', '?q=not-q&Q=yes', 'a=first;b=second&&late', 'empty=&q=%252B',
  Array.from({length: 128}, (_, i) => 'skip' + i + '=a%20b+c').join('&') + '&late=end',
]
const cases = []
for (const input of inputs) {
  const target = '/lookup?' + input
  const res = await router.fetch(new Request('https://query.example' + target))
  assert.equal(res.status, 200, target)
  const expected = await res.json()
  assert.deepEqual(expected, keys.map(k => new URL('https://query.example' + target).searchParams.get(k)))
  cases.push({ target, expected })
}
assert.equal(cases.length, 30)
console.log(JSON.stringify({ keys, cases }))
