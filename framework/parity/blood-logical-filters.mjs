import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { table, column as c, hasMany } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'
import * as operators from 'remix/data-table/operators'

assert.ok(existsSync('.logical-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite' })
const boxes = table({ name: 'boxes', columns: { id: c.integer() } })
const cards = table({ name: 'cards', columns: {
  id: c.integer(), rank: c.integer(), owner: c.integer(), opened: c.text(), team: c.text(),
  flag: c.boolean(), details: c.json(), modified: c.timestamp(), selected: c.integer(), token: c.binary(),
} })

function predicate([op, ...input]) {
  assert.ok(['object', 'columns'].includes(op) || Object.hasOwn(operators, op))
  if (op === 'and' || op === 'or') return operators[op](...input.map(predicate))
  const [column, ...args] = input
  if (op === 'columns') return operators[args[0]](cards[column], cards[args[1]])
  const values = args.map(v => v === null ? null :
    column === 'modified' ? new Date(v) : column === 'token' ? Uint8Array.from(v) : v)
  if (op === 'object') return { [column]: values[0] }
  if (op === 'inList' || op === 'notInList') return operators[op](column, values)
  return operators[op](column, ...values)
}

const ids = rows => rows.map(row => row.id)
const answers = []
try {
  for (const {tree, write} of JSON.parse(readFileSync(0, 'utf8'))) {
    try {
      const where = predicate(tree)
      const query = db.query(cards).where(where).orderBy('id').select('id')
      const link = hasMany(boxes, cards, { foreignKey:'owner', targetKey:'id' })
      const parents = await db.query(boxes).orderBy('id').with({ hits: link.where(where).orderBy('id') }).all()
      const answer = { rows:ids(await query.all()), count:await query.count(), exists:await query.exists(),
        related:parents.map(row => ids(row.hits)), changed:[] }
      if (write) {
        const outcome = await db.updateMany(cards, { selected:1 }, { where })
        answer.changed = ids(await db.query(cards).where({ selected:1 }).orderBy('id').all())
        assert.equal(outcome.affectedRows, answer.changed.length)
        await db.updateMany(cards, { selected:0 }, { where:{ selected:1 } })
      }
      answers.push(answer)
    } catch (error) {
      assert.match(error.cause?.message ?? error.message, /unknown predicate column|no such column/i)
      answers.push(null)
    }
  }
} finally {
  await db.close()
}
process.stdout.write(JSON.stringify(answers))
