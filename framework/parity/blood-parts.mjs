import assert from 'node:assert/strict'
import {uploads} from './uploads.mjs'
import fixture from './uploads.json' with {type:'json'}

assert.equal(Object.getPrototypeOf(uploads.multipart[0].next.result[0][0].headers),null)
const data=JSON.stringify(uploads)
assert.deepEqual(JSON.parse(data),fixture)
process.stdout.write(data)
