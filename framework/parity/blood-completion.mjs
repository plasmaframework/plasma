import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runRemix} from 'remix/cli'

const inputs = JSON.parse(readFileSync(0,'utf8'))
const results = []
const write = process.stdout.write
for (const tokens of inputs) {
  const words = ['remix',...tokens]
  let text = ''
  try {
    process.stdout.write = data => { text += data; return true }
    const code = await runRemix(['completion','--',String(words.length - 1),...words])
    assert.equal(code,0)
  } finally {
    process.stdout.write = write
  }
  results.push(text)
}
console.log(JSON.stringify(results))
