export function createMigrationRegistry(initial = []) {
  const entries = new Map()
  const registry = {
    register(migration) {
      const { id } = migration
      if (entries.has(id)) throw new Error('Duplicate migration id: ' + id)
      entries.set(id, migration)
    },
    list() {
      return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id))
    }
  }
  for (const migration of initial) registry.register(migration)
  return registry
}

export function parseMigrationDirectoryName(name) {
  const parts = name.match(/^(\d{1,64})_(.+)$/)
  if (!parts) throw new Error('Invalid migration directory name "' + name +
    '". Expected format <digits>_<name> with 1 to 64 digits')
  return { id: parts[1], name: parts[2] }
}
