import type {FileHandle} from 'node:fs/promises'
import type {LazyFile} from './lazy-file.js'

export interface OpenLazyFileOptions {
  /** Defaults to the supplied path. Override before exposing a local name. */
  name?: string
  /** Defaults to the MIME type for the path, or an empty string. */
  type?: string
  /** Milliseconds since the Unix epoch. Defaults to the file's modification time. */
  lastModified?: number
}

/**
 * Snapshot regular file metadata now and open a fresh reader on first pull.
 * Use trusted, stable paths. Reads follow links and can observe replacement files.
 */
export declare function openLazyFile(filename: string, options?: OpenLazyFileOptions): LazyFile

/**
 * Create or truncate a trusted path, or write at an open descriptor's current offset.
 * Takes ownership of the descriptor. Failed writes can leave partial contents.
 */
export declare function writeFile(to: string | number | FileHandle, file: {
  stream(): ReadableStream<Uint8Array>
}): Promise<void>

export {}
