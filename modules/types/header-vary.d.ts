export interface VaryInit {
  headerNames: string[]
}

/** Case-insensitive request field names with their original spelling. */
export declare class Vary implements VaryInit, Iterable<string> {
  #private
  constructor(init?: string | string[] | VaryInit)
  get headerNames(): string[]
  get size(): number
  has(headerName: string): boolean
  add(headerName: string): void
  delete(headerName: string): void
  clear(): void
  forEach(callback: (headerName: string, vary: Vary) => void, thisArg?: any): void
  [Symbol.iterator](): IterableIterator<string>
  toString(): string
  static from(value: string | string[] | VaryInit | null): Vary
}

export {}
