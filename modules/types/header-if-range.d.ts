/** Permit a range for an unchanged representation. */
export declare class IfRange {
  value: string
  constructor(init?: string | Date)
  /** Compare a quoted strong entity tag or an HTTP date to the second. */
  matches(resource: {etag?: string | null, lastModified?: number | Date | null}): boolean
  toString(): string
  static from(value: string | Date | null): IfRange
}

export {}
