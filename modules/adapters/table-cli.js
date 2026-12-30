// Programmatic adapter for a caller-supplied database. Command-line
// confirmation and environment selection belong to the native CLI.
export async function runRemixDb(options) {
  const {command,db} = options
  switch (command) {
    case 'migrate':
    case 'rollback': {
      const down = command === 'rollback'
      const {to,journalTable} = options
      const plan = {journalTable}
      if (to !== undefined) plan.to = to
      if (down) {
        if (to !== undefined && options.step !== undefined) {
          throw new Error('Cannot combine "to" and "step" migration options in the same run')
        }
        if (to === undefined) plan.step = options.step ?? 1
        plan.direction = 'down'
        plan.dryRun = options.dryRun
      }
      const result = await db.migrate(options.migrations,plan)
      const entries = down ? result.reverted : result.applied
      if (!entries.length) console.log(down ? 'no migrations to revert' : 'no pending migrations')
      const action = !down ? 'applied ' : plan.dryRun ? 'would revert ' : 'reverted '
      for (const {id,name} of entries) console.log(action+id+'_'+name)
      break
    }
    case 'status': {
      const rows = await db.migrationStatus(options.migrations,{journalTable:options.journalTable})
      for (const {id,name,status} of rows) console.log(id+' '+name+' '+status)
      break
    }
    case 'reset': {
      const {migrations,seed,journalTable} = options
      await db.reset({migrations,seed,journalTable})
      console.log('database reset')
      break
    }
    case 'seed':
      await options.seed(db)
      console.log('database seeded')
      break
    case 'wipe':
      await db.wipe()
      break
    default:
      throw new Error('Unknown database command: '+command)
  }
  return 0
}
