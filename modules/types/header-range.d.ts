export interface RangeInit {
  unit?: string
  /** The list stays live. An omitted start makes end a suffix length. Other ends are inclusive. */
  ranges?: Array<{start?: number, end?: number}>
}

/** Requested ranges in their original order. */
export declare class Range implements RangeInit {
  unit: string
  ranges: Array<{start?: number, end?: number}>
  constructor(init?: string | RangeInit)
  /** Reject an invalid set even if another member would be satisfiable. */
  canSatisfy(resourceSize: number): boolean
  /** Resolve each usable member to inclusive positions. An empty file has none. */
  normalize(resourceSize: number): Array<{start: number, end: number}>
  toString(): string
  static from(value: string | RangeInit | null): Range
}

export {}
