type SameSite = 'Lax' | 'Strict' | 'None'
export interface CookieProperties {
  domain?: string
  expires?: Date
  httpOnly?: boolean
  maxAge?: number
  partitioned?: boolean
  path?: string
  sameSite?: SameSite | Lowercase<SameSite>
  secure?: boolean
}
export interface SetCookieInit extends CookieProperties {
  name?: string
  value?: string
}
export interface SetCookie extends SetCookieInit {
  sameSite?: SameSite
}
export declare class SetCookie {
  constructor(init?: string | SetCookieInit)
  toString(): string
  static from(value: string | SetCookieInit | null): SetCookie
}
export {}
