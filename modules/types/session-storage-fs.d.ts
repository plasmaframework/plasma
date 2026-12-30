import type {SessionStorage} from './session.js'

export interface FsSessionStorageOptions {
  /** Reuse unknown identifiers only after verifying them independently. */
  useUnknownIds?: boolean
}

/**
 * Store JSON records in a trusted, dedicated directory. Share one instance to
 * order writes within the process. Expiry and cookie signing are separate.
 */
export declare function createFsSessionStorage(directory: string, options?: FsSessionStorageOptions): SessionStorage

export {}
