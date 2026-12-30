export interface ContentDispositionInit {
  type?: string
  name?: string
  filename?: string
  filenameSplat?: string
}
export interface ContentDisposition extends ContentDispositionInit {}
export declare class ContentDisposition {
  constructor(init?: string | ContentDispositionInit)
  /** The decoded extended filename if available, falling back to the ordinary filename. */
  get preferredFilename(): string | undefined
  toString(): string
  static from(value: string | ContentDispositionInit | null): ContentDisposition
}

export {}
