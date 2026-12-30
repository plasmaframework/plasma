export interface ContentRangeInit {
  unit?: string
  start?: number | null
  end?: number | null
  size?: number | '*'
}

/** An inclusive response interval or a wildcard for an unsatisfied request. */
export declare class ContentRange implements ContentRangeInit {
  unit: string
  start: number | null
  end: number | null
  size?: number | '*'
  constructor(init?: string | ContentRangeInit)
  toString(): string
  static from(value: string | ContentRangeInit | null): ContentRange
}

export {}
