export interface IfNoneMatchInit {
  tags: string[]
}

/** Compare a selected representation with a client's cached entity tags. */
export declare class IfNoneMatch implements IfNoneMatchInit {
  tags: string[]
  constructor(init?: string | string[] | IfNoneMatchInit)
  /** Test membership without wildcard matching. */
  has(tag: string): boolean
  /** Match a wildcard or the same opaque tag at either strength. */
  matches(tag: string): boolean
  toString(): string
  static from(value: string | string[] | IfNoneMatchInit | null): IfNoneMatch
}

export {}
