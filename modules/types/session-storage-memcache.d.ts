import type {SessionStorage} from './session.js'

export interface MemcacheSessionStorageOptions {
  useUnknownIds?: boolean
  /** Up to 186 printable ASCII characters without spaces. Defaults to remix:session: */
  keyPrefix?: string
  /** Zero disables expiry. Durations above 30 days use an absolute Unix deadline. */
  ttlSeconds?: number
}

/** Node TCP client for a trusted Memcached host or host:port. Defaults to port 11211. */
export declare function createMemcacheSessionStorage(server: string, options?: MemcacheSessionStorageOptions): SessionStorage

export {}
