import type { MigrationDescriptor, Seed } from './table-migrations.js'

/** Read trusted SQL scripts in migration directories, without executing them. */
export declare function loadMigrations(directory: string): Promise<MigrationDescriptor[]>
/** Read a trusted SQL file once and return a callback for a supplied database. */
export declare function loadSeed(filename: string): Promise<Seed>

export {}
