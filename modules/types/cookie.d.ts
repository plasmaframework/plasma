import type {CookieProperties} from './header-set-cookie.js'

export interface CookieOptions extends CookieProperties {
  decode?: (value: string) => string
  /** A custom codec must return a cookie-safe string. */
  encode?: (value: string) => string
  /** The first key signs new cookies. All keys can verify existing cookies. */
  secrets?: string[]
}

/** The default encoding is UTF-8 and Base64. Signing does not encrypt the payload. */
export declare class Cookie {
  #private
  constructor(name: string, options?: CookieOptions)
  get domain(): string | undefined
  get expires(): Date | undefined
  get httpOnly(): boolean | undefined
  get maxAge(): number | undefined
  get name(): string
  parse(headerValue: string | null): Promise<string | null>
  get partitioned(): boolean
  get path(): string
  get sameSite(): 'Strict' | 'Lax' | 'None'
  get secure(): boolean | undefined
  serialize(value: string, props?: CookieProperties): Promise<string>
  get signed(): boolean
}
export declare function createCookie(name: string, options?: CookieOptions): Cookie

export {}
