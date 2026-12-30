export interface ContentTypeInit {
  mediaType?: string
  charset?: string
  boundary?: string
}
export interface ContentType extends ContentTypeInit {}
export declare class ContentType {
  constructor(init?: string | ContentTypeInit)
  toString(): string
  static from(value: string | ContentTypeInit | null): ContentType
}

export {}
