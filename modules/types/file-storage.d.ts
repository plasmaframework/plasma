export type FileLike = File
export interface FileKey { key: string }
export interface FileMetadata extends FileKey {
  name: string
  size: number
  type: string
  lastModified: number
}
export interface ListOptions {
  prefix?: string
  cursor?: string
  limit?: number
  includeMetadata?: boolean
}
export interface ListResult<O extends ListOptions> {
  cursor?: string
  files: Array<O extends {includeMetadata:true} ? FileMetadata : FileKey>
}
type Result<T> = T | Promise<T>
export interface FileStorage<F extends FileLike=FileLike> {
  get(key: string): Result<F | null>
  has(key: string): Result<boolean>
  list<O extends ListOptions>(options?: O): Result<ListResult<O>>
  put(key: string,file: FileLike): Result<F>
  remove(key: string): Result<void>
  set(key: string,file: FileLike): Result<void>
}

export {}
