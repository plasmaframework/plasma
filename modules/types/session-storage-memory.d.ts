import type {SessionStorage} from './session.js'

interface Options {
  /** Reuse an unknown identifier only for trusted, independently verified input. */
  useUnknownIds?: boolean
}

/**
 * In-memory storage for development and tests. Use structured-cloneable data
 * without shared memory. Unsupported values reject the save with DataCloneError.
 * Records have no built-in expiry and overlapping saves are last-writer-wins.
 */
export declare function createMemorySessionStorage(options?: Options): SessionStorage

export {}
