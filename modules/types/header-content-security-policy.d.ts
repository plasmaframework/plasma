export interface ContentSecurityPolicyInit {
  defaultSrc?: readonly string[]
  scriptSrc?: readonly string[]
  scriptSrcElem?: readonly string[]
  scriptSrcAttr?: readonly string[]
  styleSrc?: readonly string[]
  styleSrcElem?: readonly string[]
  styleSrcAttr?: readonly string[]
  imgSrc?: readonly string[]
  fontSrc?: readonly string[]
  connectSrc?: readonly string[]
  mediaSrc?: readonly string[]
  objectSrc?: readonly string[]
  frameSrc?: readonly string[]
  childSrc?: readonly string[]
  workerSrc?: readonly string[]
  manifestSrc?: readonly string[]
  baseUri?: readonly string[]
  formAction?: readonly string[]
  frameAncestors?: readonly string[]
  sandbox?: readonly string[]
  upgradeInsecureRequests?: boolean
  reportTo?: string
  reportUri?: readonly string[]
  trustedTypes?: readonly string[]
  requireTrustedTypesFor?: readonly string[]
}
type Source = string | ContentSecurityPolicyInit | ContentSecurityPolicy
export declare class ContentSecurityPolicy {
  #private
  constructor(init?: Source)
  /** Returns a copy. Use set() to replace the stored directive. */
  get(name: string): string[] | undefined
  set(name: string, values: readonly string[]): void
  delete(name: string): void
  toString(): string
  static from(value: Source | null): ContentSecurityPolicy
}
export {}
