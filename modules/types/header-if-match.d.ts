export interface IfMatchInit {
  tags: string[]
}

/** Require a matching strong entity tag before applying an operation. */
export declare class IfMatch implements IfMatchInit {
  tags: string[]
  constructor(init?: string | string[] | IfMatchInit)
  /** Test membership without wildcard matching. */
  has(tag: string): boolean
  /** An absent precondition and a wildcard both pass. */
  matches(tag: string): boolean
  toString(): string
  static from(value: string | string[] | IfMatchInit | null): IfMatch
}

export {}
