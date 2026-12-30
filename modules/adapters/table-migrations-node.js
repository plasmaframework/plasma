import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseMigrationDirectoryName } from './table-migrations-api.js'

async function script(path, file) {
  try { return await readFile(join(path, file), 'utf8') }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

// Read trusted project files in diagnostic order. The loader never runs SQL.
export async function loadMigrations(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const directories = entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
  directories.sort((a, b) => a.localeCompare(b))
  const migrations = [], seen = new Set()
  let width
  for (const dir of directories) {
    const { id, name } = parseMigrationDirectoryName(dir)
    width ??= id.length
    if (width !== id.length) {
      throw new Error('Migration directory "' + dir + '" has a ' + id.length +
        '-digit prefix; expected ' + width + ' digits. All migration prefixes must have the same number of digits.')
    }
    if (seen.has(id)) throw new Error('Duplicate migration id "' + id + '" inferred from directory "' + dir + '"')
    seen.add(id)
    const path = join(directory, dir)
    const up = await script(path, 'up.sql')
    if (up === undefined) throw new Error('Migration directory "' + dir + '" is missing up.sql')
    const down = await script(path, 'down.sql')
    migrations.push({ id, name, up, down, path })
  }
  return migrations
}

export async function loadSeed(filename) {
  const sql = await readFile(filename, 'utf8')
  return db => db.executeScript(sql)
}
