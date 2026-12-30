type Values = Record<string, unknown>
type Data<V extends Values, F extends Values> = [V, F]

/** Persistent values and one-request flash data. */
export declare class Session<V extends Values = Values, F extends Values = Values> {
  #private
  constructor(id?: string, initialData?: Data<V, F>)
  /** Persistent data and outgoing flash for the next read. */
  get data(): Data<V, F>
  get deleteId(): string | undefined
  destroy(): void
  get destroyed(): boolean
  get dirty(): boolean
  flash<K extends keyof F>(key: K, value: F[K]): void
  get<K extends keyof V>(key: K): V[K] | undefined
  get<K extends keyof F>(key: K): F[K] | undefined
  get(key: string): undefined
  has(key: keyof V | keyof F): boolean
  get id(): string
  /** Pass true to remove the original record when saving. */
  regenerateId(deleteOldSession?: boolean): void
  set<K extends keyof V>(key: K, value: V[K]): void
  get size(): number
  unset(key: keyof V): void
}
export declare function createSession<V extends Values = Values, F extends Values = Values>(
  id?: string, initialData?: Data<V, F>
): Session<V, F>
export declare function createSessionId(): string

/** Raw cookie values only. Cookie verification and expiry belong to the request layer. */
export interface SessionStorage {
  read(cookie: string | null): Promise<Session>
  /** null preserves the current cookie. An empty string clears it. */
  save(session: Session): Promise<string | null>
}
export {}
