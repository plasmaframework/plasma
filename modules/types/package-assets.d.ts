import type {
  AssetRequestTransformMap, AssetServerFilesOptions, AssetTransformInvocation, ModuleLoader
} from './asset-files.js'

export { createFsFileCache, defineFileTransform } from './asset-files.js'
export type { FileCache, FsFileCacheOptions, ModuleLoader } from './asset-files.js'

export type AssetAccessRule =
  | { kind: 'file', value: string }
  | { kind: 'injected', value: string }
  | { kind: 'package', value: string }
export interface AssetAccessDetails {
  allowed: boolean
  allowedBy?: AssetAccessRule
  deniedBy?: string
}
export type AssetKind = 'file' | 'script' | 'style' | 'unsupported'
export type AssetStatus = 'denied' | 'missing' | 'not-allowed' | 'reachable' | 'unmapped' | 'unsupported'
/** Inspection may disclose absolute paths. Expose it only to trusted development tools. */
export interface AssetDetails {
  access?: AssetAccessDetails
  filePath?: string
  fileRoot?: string
  status: AssetStatus
  type?: AssetKind
  url?: string
  urlRoot?: string
}
export type ScriptImportMap = {
  imports: Record<string, string>
  scopes?: Record<string, Record<string, string>>
}
export interface ScriptEntry {
  href: string
  preloads: string[]
  importMap: ScriptImportMap
}

type Data = null | boolean | number | string | Data[] | { [key: string]: Data }
type BrowserEvent =
  | { type: 'update', data: Record<string, Data>, files?: string[] }
  | { type: 'reload', files?: string[] }
type FileEvent = { event: 'add' | 'change' | 'unlink', filePath: string }
type ChannelFactory = () => BrowserHmrChannel | undefined | Promise<BrowserHmrChannel | undefined>
export interface BrowserHmrChannel {
  readonly url: string
  close(): void
  onFileEvents(handler: (events: readonly FileEvent[]) => Promise<readonly BrowserEvent[]>): () => void
  updateWatchedFiles(delta: { add: readonly string[], remove: readonly string[] }): void
}

type Browser = 'chrome' | 'edge' | 'firefox' | 'ie' | 'ios' | 'opera' | 'safari' | 'samsung'
type Version = `${number}` | `${number}.${number}` | `${number}.${number}.${number}`
type Target = Partial<Record<Browser, Version>> & { es?: string }
export interface AssetServerOptions<T extends AssetRequestTransformMap = {}> {
  /** Match pinned source prefilter and declaration visibility rules. */
  compatibility?: 'remix-3.5.0'
  /** Maximum input and transformed file bytes. Default 32 MiB, Node string limit in compatibility mode. */
  maxSourceBytes?: number
  basePath: string
  /** Public pathnames mapped to non-overlapping directories under rootDir or explicitly mounted parent packages. */
  mounts?: Readonly<Record<string, string>>
  rootDir?: string
  /** Plasma extension. Canonical absolute ancestor for lockfiles and explicit
   * ../node_modules mounts. Parent packages also require allowPackages. */
  packageWorkspace?: string
  /** Follow named package links only inside approved mounts or stores. */
  allowPackageLinks?: boolean
  /** Canonical external store, mutually exclusive with virtualStoreRoot. */
  virtualStore?: string
  /** Canonical external boundary for pnpm store discovery. */
  virtualStoreRoot?: string
  allowFiles: readonly string[]
  /** Plasma only. Exact allowFiles rules to widen for Remix's dotted *** behaviour.
   * A dot may match even a directory separator. Discovery stays literal. */
  remixTripleStarGrants?: readonly string[]
  allowPackages?: readonly string[]
  /** Plasma only. Exact local mount directories whose own physical node_modules
   * may supply additional installations of the named packages. */
  allowPackageMounts?: readonly string[]
  denyFiles?: readonly string[]
  /** Fingerprinting requires watch: false. */
  fingerprint?: boolean
  target?: Target
  sourceMaps?: 'inline' | 'external'
  sourceMapSourcePaths?: 'url' | 'absolute'
  minify?: boolean
  scripts?: { define?: Record<string, string>, external?: string[], loaders?: readonly ModuleLoader[] }
  files?: AssetServerFilesOptions<T>
  /** The channel factory is invoked once when watch mode is active. */
  hmr?: ChannelFactory | { channel: ChannelFactory, moduleImporter?: string }
  watch?: boolean | { ignore?: readonly string[], poll?: boolean, pollInterval?: number }
  onError?: (error: unknown) => void | Response | Promise<void | Response>
}

type CreateOptions<T extends AssetRequestTransformMap> = Omit<AssetServerOptions<T>, 'files'> & {
  files?: Omit<AssetServerFilesOptions<T>, 'transforms'> & { transforms?: T }
}
export interface AssetServer<T extends AssetRequestTransformMap = {}> {
  fetch(request: Request): Promise<Response | null>
  getHref(filePath: string, options?: { transform: readonly AssetTransformInvocation<T>[] }): Promise<string>
  getScriptEntry(filePath: string): Promise<ScriptEntry>
  getPreloads(filePath: string | readonly string[]): Promise<string[]>
  getImportMap(filePath: string | readonly string[]): Promise<ScriptImportMap>
  getAssetDetails(input: string): Promise<AssetDetails>
  getAssets(): Promise<AssetDetails[]>
  close(): Promise<void>
}

export declare function createAssetServer<const T extends AssetRequestTransformMap = {}>(
  options: CreateOptions<T>
): AssetServer<T>

export {}
