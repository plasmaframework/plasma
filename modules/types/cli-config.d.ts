export interface RemixConfig {
  assets?: RemixAssetsConfig
  db?: RemixDbCommandConfig
  doctor?: RemixDoctorCommandConfig
  test?: RemixTestCommandConfig
}

export interface RemixAssetsConfig {
  allowFiles: readonly string[]
  allowPackages?: readonly string[]
  basePath: string
  denyFiles?: readonly string[]
  files?: { extensions: readonly string[] }
  mounts?: Readonly<Record<string, string>>
  /** Plasma-only setting in plasma.json. The asset server checks that this
   * canonical absolute directory is an ancestor of the asset root. */
  packageWorkspace?: string
  /** Plasma-only grant for named packages at exact local mount directories. */
  allowPackageMounts?: readonly string[]
  /** Plasma-only package link and external store settings. */
  allowPackageLinks?: boolean
  virtualStore?: string
  virtualStoreRoot?: string
  /** Absolute path, resolved against the configuration file. */
  rootDir: string
}

export type RemixDbString = string | { env: string, default?: string }
export type RemixDbAdapterConfig =
  | { type: 'sqlite', filename: RemixDbString, foreignKeys?: boolean, busyTimeout?: number }
  | { type: 'postgres', connectionString: RemixDbString, maintenanceDatabase?: string, template?: string }
  | { type: 'mysql', uri: RemixDbString, characterSet?: string, collation?: string }
export interface RemixDbCommandConfig {
  adapter: RemixDbAdapterConfig
  migrations?: { directory: string, journalTable?: string }
  seed?: string
}

export interface RemixDoctorCommandConfig { strict?: boolean }
export interface RemixTestCommandConfig {
  browserFiles?: string[]
  concurrency?: number
  coverage?: {
    branches?: number
    dir?: string
    enabled?: boolean
    exclude?: string[]
    functions?: number
    include?: string[]
    lines?: number
    statements?: number
  }
  e2eFiles?: string[]
  exclude?: string[]
  files?: string[]
  only?: string[]
  playwright?: { configFile?: string, echo?: boolean, open?: boolean, projects?: string[] }
  pool?: 'forks' | 'threads'
  quiet?: boolean
  reporter?: 'spec' | 'files' | 'tap' | 'dot'
  setup?: string
  type?: ('server' | 'browser' | 'e2e')[]
  watch?: boolean
}

/** Load a file or search ancestors for the nearest plasma.json or remix.json.
 * Database environment references are returned without reading the environment. */
export declare function loadConfig(from?: string | URL): Promise<RemixConfig>
export declare function findConfigPath(startDirectory: string): Promise<string | undefined>
export declare function loadRemixConfig(cwd: string, configPath?: string): Promise<RemixConfig>
