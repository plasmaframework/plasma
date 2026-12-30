import {column, hasMany, query, table} from 'plasma/data-table'
import {createMigrationRegistry} from 'plasma/data-table/migrations'
import {eq} from 'plasma/data-table/operators'
import {createSqliteDatabase} from 'plasma/data-table/sqlite'

const albums = table({name:'albums', columns:{id:column.integer(), title:column.text()}})
const songs = table({name:'songs', columns:{
  id:column.integer(), album_id:column.integer(), title:column.text()
}})
const tracks = hasMany(albums, songs).orderBy('id')
const migrations = createMigrationRegistry([{
  id:'001', name:'catalogue',
  up:`CREATE TABLE albums(id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      CREATE TABLE songs(id INTEGER PRIMARY KEY, album_id INTEGER REFERENCES albums(id), title TEXT NOT NULL);`,
  down:'DROP TABLE songs; DROP TABLE albums;'
}])

export async function recordAlbum(title, titles) {
  const db = createSqliteDatabase({filename:':memory:', foreignKeys:true})
  try {
    await db.migrate(migrations)
    const album = await db.transaction(async tx => {
      const row = await tx.create(albums, {title}, {returnRow:true})
      await tx.createMany(songs, titles.map(name=>({album_id:row.id, title:name})))
      return row
    })
    const byId = query(albums).where(eq(albums.id, album.id))
    return await db.exec(byId.with({tracks}).first())
  } finally {
    await db.close()
  }
}
