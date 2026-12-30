/** One instance owns its directory. Application caches may decline any insertion. */
export interface FileCache {
  get(key: string): File | null | Promise<File | null>
  put(key: string, file: File): File | void | Promise<File | void>
}
export interface FsFileCacheOptions {
  /** Dedicated directory resolved when the cache is created. */
  directory?: string
  maxEntries?: number
  /** Includes the encoded name, timestamps and checksum. */
  maxFileSize?: number
  maxTotalSize?: number
}
export declare function createFsFileCache(options?: FsFileCacheOptions): FileCache

type Mode = true | 'optional' | undefined
type Param<M extends Mode> = M extends true ? string : M extends 'optional' ? string | undefined : undefined
type Result = string | Uint8Array | {content: string | Uint8Array, extension?: string}
interface FileContext {
  extension: string
  filePath: string
}
// Preserve literal URL arguments without narrowing untrusted incoming request values.
declare const signature: unique symbol
type RequestTransform<P extends string, M extends Mode> = {
  readonly [signature]?: [P, M]
  extensions?: readonly string[]
  transform(bytes: Uint8Array, context: FileContext & {param: Param<M>}): Result | Promise<Result>
} & (M extends undefined ? {param?: undefined} : {param: M})
export declare function defineFileTransform(transform: RequestTransform<string, undefined>): RequestTransform<string, undefined>
export declare function defineFileTransform<const P extends string = string>(transform: RequestTransform<P, true>): RequestTransform<P, true>
export declare function defineFileTransform<const P extends string = string>(transform: RequestTransform<P, 'optional'>): RequestTransform<P, 'optional'>

type GlobalHandler = (bytes: Uint8Array, context: FileContext) => Result | null | Promise<Result | null>
type GlobalTransform = {name?: string, extensions?: readonly string[], transform: GlobalHandler}
export type AssetRequestTransformMap = Readonly<Record<string, RequestTransform<string, Mode>>>
export interface AssetServerFilesOptions<T extends AssetRequestTransformMap = {}> {
  extensions: readonly string[]
  transforms?: T
  maxRequestTransforms?: number
  globalTransforms?: readonly (GlobalHandler | GlobalTransform)[]
  cache?: FileCache
  cacheKey?: string
}
type Invocation<N extends string, P extends string, M extends Mode> =
  M extends true ? readonly [N, P] :
  M extends 'optional' ? N | readonly [N] | readonly [N, P] : N | readonly [N]
export type AssetTransformInvocation<T extends AssetRequestTransformMap> = {
  [N in keyof T & string]: T[N] extends {readonly [signature]?: [infer P extends string, infer M extends Mode]}
    ? Invocation<N, P, M> : never
}[keyof T & string]

type Float16 = typeof globalThis extends {Float16Array: {prototype: infer T}} ? T : never
type LoadSource = string | ArrayBuffer | Int8Array | Int16Array | Int32Array | BigInt64Array |
  Uint8Array | Uint8ClampedArray | Uint16Array | Uint32Array | BigUint64Array | Float16 | Float32Array | Float64Array
interface LoadContext {
  conditions: string[]
  format: string | null | undefined
  importAttributes: Record<string, string | undefined>
  moduleUrl?: string
}
interface LoadResult {
  format: string | null | undefined
  shortCircuit?: boolean
  source?: LoadSource
}
type NextLoader = (url: string, overrides?: Partial<LoadContext>) => LoadResult
export type ModuleLoader = (url: string, context: LoadContext, nextLoad: NextLoader) => LoadResult
