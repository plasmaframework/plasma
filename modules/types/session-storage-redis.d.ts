import type {SessionStorage} from './session.js'

export interface RedisSessionStorageClient {
  get(key: string): string | null | Promise<string | null>
  set(key: string, value: string): unknown
  del(key: string): unknown
  setEx?(key: string, ttlSeconds: number, value: string): unknown
  expire?(key: string, ttlSeconds: number): unknown
  /** Atomically SET with XX and optional EX. Return false for a missing record. */
  updateSession?(key: string, value: string, ttlSeconds?: number): boolean | Promise<boolean>
}

export interface RedisSessionStorageOptions {
  keyPrefix?: string
  /** Seconds, rounded down with a minimum of one. Omit for no expiry. */
  ttl?: number
  useUnknownIds?: boolean
}

/** The caller supplies a connected client and owns its lifetime. */
export declare function createRedisSessionStorage(client: RedisSessionStorageClient, options?: RedisSessionStorageOptions): SessionStorage

export {}
