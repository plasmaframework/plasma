import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { table, column as c, sql, rawSql } from 'remix/data-table'
import { eq, and, gte } from 'remix/data-table/operators'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

assert.equal(JSON.parse(readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const { schema, inputs } = JSON.parse(readFileSync(0))
const db = createSqliteDatabase({ filename: ':memory:' })
const teams = table({ name: 'teams', columns: { id: c.integer(), name: c.text() } })
const work = table({ name: 'work', columns: { id: c.integer(), team: c.integer(), label: c.text(), score: c.integer() } })
const people = table({ name: 'people', columns: { id: c.integer(), job: c.integer() } })
const output = []
try {
  for (const statement of schema) await db.exec(statement)
  for (const { kind, cut, direction, limit, offset, name } of inputs) {
    if (kind === 'tag') {
      const fragment = rawSql('score >= ?', [cut])
      const tag = sql`SELECT id AS num, label AS title FROM work WHERE ${fragment} AND (label = ${name} OR id IN ${[1, 3, 4]}) ORDER BY id`
      const nested = sql`values ${[name, [cut, null], fragment, [2, [3, 4]]]}`
      const rows = (await db.exec(tag)).rows
      output.push({ tag, nested, rows })
      assert.throws(() => sql`select ${[1, []]}`, /empty array/)
      continue
    }
    const on = and(eq(teams.id, work.team), gte(work.score, cut))
    let q = db.query(teams).join(work, on, ['left', 'right'].includes(kind) ? kind : 'inner')
    if (kind === 'extra' || kind === 'later') {
      q = q.join(people, eq(work.id, people.job), kind === 'later' ? 'right' : 'left')
        .select({ num: teams.id, title: work.label, person: people.id })
        .orderBy(teams.id, direction).orderBy(work.id).orderBy(people.id)
    } else if (kind === 'group' || kind === 'distinct') {
      q = q.select({ num: teams.id, title: teams.name }).orderBy(teams.id, direction)
      q = kind === 'group' ? q.groupBy(teams.id, teams.name).having(gte(teams.id, 2)) : q.distinct()
    } else {
      if (kind === 'where') q = q.where(eq(work.label, name))
      q = q.select({ num: teams.id, title: work.label }).orderBy(teams.id, direction).orderBy(work.id)
    }
    output.push({ rows: await q.limit(limit).offset(offset).all() })
  }
  console.log(JSON.stringify(output))
} finally {
  await db.close()
}
