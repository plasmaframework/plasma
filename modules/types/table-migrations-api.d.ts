import type { MigrationDescriptor, MigrationRegistry } from './table-migrations.js'

export type {
  DatabaseMigrateOptions, DatabaseMigrationStatusOptions, DatabaseResetOptions, MigrateResult,
  MigrationDescriptor, MigrationDirection, MigrationJournalRow, MigrationRegistry,
  MigrationStatus, MigrationStatusEntry, MigrationTransactionMode
} from './table-migrations.js'

export declare function createMigrationRegistry(initial?: MigrationDescriptor[]): MigrationRegistry
export declare function parseMigrationDirectoryName(name: string): { id: string, name: string }

export {}
