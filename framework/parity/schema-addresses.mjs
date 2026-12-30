// Use the pinned schemas where they run. Address checks parse strings only.
// No fixture is navigated to and no DNS or network result affects the tests.
import assert from 'node:assert/strict'
import * as schema from 'remix/data-schema'
import * as checks from 'remix/data-schema/checks'

const rules = {url:schema.string().pipe(checks.url()), email:schema.string().pipe(checks.email())}
const rows = new Map()
function add(kind,input,strict=false) {
  const result = schema.parseSafe(rules[kind],input)
  rows.set(kind+':'+input,{kind,input,strict,result})
}

const special = ['http:','https:','ftp:','ws:','wss:','file:']
const opaque = ['local:','data:','blob:','mailto:']
const authorities = [
  '//test','///test','//','///','/','/../','a','%%%',' ','?x','user@example.test',
  '//example.test:80','//a:b@example.test','//example.test:65536',
  '//[::1]','//[::ffff:127.0.0.1]','//[2001:db8::1:2:3:4:5:6]','//[::192.168.01.1]',
  '//[f:f:f:f:f:f:f:f]','//[::]','//[:::]','//[::1%25eth0]',
  '//010.0.0.1','//0xff','//0008','//1.2.0x.4','//1.2.3.4.','//1.2.3.4..',
  '//123.456','//example.123','//a.%2F','//%23','//%20','//%E2%80%8D','//%00',
  '//example_test','//%.test','//^','//|','//a b','//.','//..','//a..b',
  '//BÜCHER.例子','//bücher.test','//xn--bcher-kva.test','//例え.テスト',
  '//xn--r8jz45g.xn--zckzah','//☕.test','//a…b','//⒈test','//\u00ad','//\u0001',
  '//\u200b','//\u200c','//\u2028','//a\ufffd','//a\u00a0','//a\u3000',
  '//\t','//\n','//\\test','//c:','//c|','//c|/foo','//C:\\foo',
  '//foo!$&\'()*+,;=','//:','//user@','//user:local@','//foo/{test}',
]
const invalidLabels = ['//xn--','//xn--.test','//xn--abc-','//xn--a','//xn--abc']
for (const scheme of [...special,...opaque]) {
  for (const suffix of ['', '/test?query#fragment']) {
    for (const host of authorities) add('url',scheme+host+suffix)
    for (const host of invalidLabels) add('url',scheme+host+suffix,special.includes(scheme))
  }
}
for (const value of ['', '/relative','//example.test','https://bücher.test/über','https://例え.テスト/東京']) {
  add('url',value)
}
for (const value of ['', '@', 'a.b', 'a@b', '@example.test', 'demo@', 'a@b@c.d',
  'a@b.c', 'a+b@example.test', 'name@bücher.test', '用戶@例え.テスト']) {
  add('email',value)
}
for (const code of [0,1,8,9,10,11,12,14,27,31,32,127,133,160,0x2000,0x200b,0x2028,0x2029,0x3000,0xfeff]) {
  const ch = String.fromCodePoint(code)
  for (const input of [`https://pre${ch}fix.test/`,`https://app.test/a${ch}b`,`${ch}https://app.test/${ch}`]) {
    add('url',input)
  }
  for (const input of [`a${ch}b@example.test`,`name@pre${ch}fix.test`,`${ch}a@b.c${ch}`]) add('email',input)
}
export const addresses = [...rows.values()]
assert.equal(addresses.length,1656)
assert.ok(addresses.filter(row=>row.strict).every(row=>row.result.success))
assert.equal(rows.get('url:https://bücher.test/über').result.success,true)
assert.equal(rows.get('url:https://pre\0fix.test/').result.success,false)
if (import.meta.main) console.log(JSON.stringify(addresses))
