import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pinned, local, requireAt } from './ui-fixture.mjs'

function packages(dir) {
  const path = dir === local ? 'plasma/data-table' : 'remix/data-table'
  const load = requireAt(dir)
  return { ...load(path), ...load(path + '/sqlite') }
}

test('installed SQLite honours unique expression terms during create, update, rollback and deletion', async () => {
  async function exercise(dir) {
    const { column:c, table, createSqliteDatabase } = packages(dir)
    const pages = table({name:'pages', columns:{id:c.integer(), title:c.text(), active:c.integer()}})
    const db = createSqliteDatabase({filename:':memory:'})
    try {
      await db.exec('create table pages(id integer primary key, title text, active integer)')
      await db.exec('create unique index folded on pages(lower(title), active) where active = 1')
      await db.create(pages,{title:'Morning',active:1})
      await db.create(pages,{title:'MORNING',active:0})
      const conflict = error => error.name === 'DataTableDatabaseError' &&
        error.cause?.message === "UNIQUE constraint failed: index 'folded'"
      await assert.rejects(db.create(pages,{title:'morning',active:1}), conflict)
      await assert.rejects(db.transaction(async tx => {
        await tx.create(pages,{title:'transient',active:1})
        await tx.update(pages,2,{active:1})
      }), conflict)
      const rows = await db.query(pages).orderBy('id').all()
      assert.deepEqual(rows.map(row=>row.title),['Morning','MORNING'])
      assert.equal(await db.delete(pages,1),true)
      const changed = await db.update(pages,2,{active:1})
      assert.equal(changed.active,1)
      const index = (await db.exec('pragma index_info(folded)')).rows
      assert.deepEqual(index.map(r=>r.cid),[-2,2])
      return {rows,changed,index,integrity:(await db.exec('pragma integrity_check')).rows}
    } finally {
      await db.close()
    }
  }
  assert.deepEqual(await exercise(local),await exercise(pinned))
})
