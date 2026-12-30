import type { Database } from './table-database.js'
import type { DatabaseDriver } from './table-driver.js'

export type MigrationTransactionMode = 'auto' | 'required' | 'none'
export type MigrationDescriptor = {
  id: string
  name: string
  up: string
  down?: string
  transaction?: MigrationTransactionMode
  path?: string
}
export type MigrationDirection = 'up' | 'down'
export type MigrationJournalRow = { id: string, name: string, checksum: string, batch: number, appliedAt: Date }
export type MigrationStatus = 'applied' | 'pending' | 'drifted' | 'missing'
export type MigrationStatusEntry = {
  id: string
  name: string
  status: MigrationStatus
  appliedAt?: Date
  batch?: number
  checksum?: string
}
export type MigrationOperationOptions = { dryRun?: boolean } & (
  { to: string, step?: never } | { to?: never, step: number } | { to?: undefined, step?: undefined }
)
export type MigrateResult = { applied: MigrationStatusEntry[], reverted: MigrationStatusEntry[], sql: string[] }
export type MigrationRegistry = { register(migration: MigrationDescriptor): void, list(): MigrationDescriptor[] }
export type Migrations = MigrationDescriptor[] | MigrationRegistry
export type Seed = (db: Database) => void | Promise<void>
export type DatabaseMigrateOptions = MigrationOperationOptions & { direction?: MigrationDirection, journalTable?: string }
export interface DatabaseMigrationStatusOptions { journalTable?: string }
export interface DatabaseResetOptions { migrations: Migrations, seed?: Seed, journalTable?: string }

export declare function checkMigrationReset(driver: DatabaseDriver, migrations: Migrations, options?: DatabaseMigrationStatusOptions): MigrationDescriptor[]
export declare function createMigrationRunner(driver: DatabaseDriver, migrations: Migrations, options?: DatabaseMigrationStatusOptions): {
  up(options?: MigrationOperationOptions): Promise<MigrateResult>
  down(options?: MigrationOperationOptions): Promise<MigrateResult>
  status(): Promise<MigrationStatusEntry[]>
}
