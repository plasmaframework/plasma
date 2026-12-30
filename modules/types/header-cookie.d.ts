export type CookieInit = Iterable<[string, string]> | Record<string, string>
export declare class Cookie implements Iterable<[string, string]> {
  #private
  constructor(init?: string | CookieInit)
  get names(): string[]
  get values(): string[]
  get size(): number
  get(name: string): string | null
  getAll(name: string): string[]
  /** Replace the first matching pair and remove later duplicates. */
  set(name: string, value: string): void
  append(name: string, value: string): void
  delete(name: string): void
  has(name: string): boolean
  clear(): void
  entries(): IterableIterator<[string, string]>
  [Symbol.iterator](): IterableIterator<[string, string]>
  forEach(callback: (name: string, value: string, header: Cookie) => void, thisArg?: any): void
  toString(): string
  static from(value: string | CookieInit | null): Cookie
}

export {}
