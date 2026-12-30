import type {FileStorage} from './file-storage.js'

/** Server-side credentials and a trusted S3-compatible endpoint. */
export interface S3FileStorageOptions {
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  region: string
  sessionToken?: string
  endpoint?: string
  /** Defaults to true for custom endpoints. */
  forcePathStyle?: boolean
  /** Receives a signed Request. Never forward it to a different authority. */
  fetch?: typeof globalThis.fetch
  /** Defaults to 8 MiB. The minimum is 5 MiB. */
  partSize?: number
  /** Maximum simultaneous HEAD requests in a metadata listing. Defaults to 32. */
  metadataConcurrency?: number
  /** Maximum control document size in bytes. Defaults to 16 MiB. */
  maxControlBytes?: number
  maxDownloadBytes?: number
  maxUploadBytes?: number
  maxParts?: number
}

/** set streams a single pass. put additionally retains the data to return a repeatable File. */
export declare function createS3FileStorage(options: S3FileStorageOptions): FileStorage<File>

export {}
