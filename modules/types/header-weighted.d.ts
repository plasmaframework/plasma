export type WeightedHeaderValueInit = Iterable<string | [string, number]> | Record<string, number>

export declare class WeightedHeaderValue implements Iterable<[string, number]> {
  #private
  constructor(
    init: string | WeightedHeaderValueInit | null | undefined,
    match: (range: string, value: string) => number | null
  )
  get weights(): number[]
  get size(): number
  accepts(value: string): boolean
  /** Resolve exact values before testing ranges, including explicit zero weights. */
  getWeight(value: string): number
  /** Return the first highest-weight offer, or null when no offer is accepted. */
  getPreferred<T extends string>(values: readonly T[]): T | null
  /** Read the exact value without range matching. */
  get(value: string): number | null
  set(value: string, weight?: number): void
  delete(value: string): void
  has(value: string): boolean
  clear(): void
  entries(): IterableIterator<[string, number]>
  [Symbol.iterator](): IterableIterator<[string, number]>
  forEach(callback: (value: string, weight: number, header: this) => void, thisArg?: any): void
  toString(): string
}

export {}
