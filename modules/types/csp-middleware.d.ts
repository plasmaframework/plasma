import type {ContextKey,Middleware,RequestContext,ContextEntries,AnyParams} from './package-router.js'

export const CspNonce: ContextKey<string>
export function inheritCspNonce(request: Request, nonce: string): void
export function getCspNonce(context: RequestContext<AnyParams,ContextEntries>): string | undefined

type SourceList = 'defaultSrc' | 'scriptSrc' | 'scriptSrcElem' | 'scriptSrcAttr' | 'styleSrc' |
  'styleSrcElem' | 'styleSrcAttr' | 'imgSrc' | 'fontSrc' | 'connectSrc' | 'mediaSrc' |
  'objectSrc' | 'frameSrc' | 'childSrc' | 'workerSrc' | 'manifestSrc' | 'baseUri' | 'formAction' |
  'frameAncestors' | 'sandbox' | 'reportUri' | 'trustedTypes' | 'requireTrustedTypesFor'
type Directives = Partial<Record<SourceList,readonly string[]>> & {
  upgradeInsecureRequests?: boolean
  reportTo?: string
}
interface PolicyObject {
  get(name:string):string[] | undefined
  set(name:string, tokens:readonly string[]):void
  delete(name:string):void
  toString():string
}
export type CspPolicy = string | Directives | PolicyObject
export interface CspPolicyContext {nonce:string; context:RequestContext}
export type CspPolicyFactory = (request:CspPolicyContext) => CspPolicy | Promise<CspPolicy>
type Source = CspPolicy | CspPolicyFactory
export type CspOptions = {
  policy?: Source
  reportOnlyPolicy?: Source
  reportingEndpoints?: Readonly<Record<string,string>>
  filter?: (response:Response)=>boolean
} & ({policy:Source} | {reportOnlyPolicy:Source})

type InvalidPolicy<P> = P extends (...args:never[])=>infer R
  ? Awaited<R> extends CspPolicy ? InvalidPolicy<Awaited<R>> : true
  : P extends string | undefined ? never
  : P extends PolicyObject ? 'toString' extends keyof P ? never : true
  : Exclude<keyof P,keyof Directives>

// Keep policy keys generic for factory inference and the surrounding options
// concrete for excess-property checking. One non-null policy is required.
type Settings = Omit<CspOptions,'policy'|'reportOnlyPolicy'>
type RequiredSource = {policy:{}} | {reportOnlyPolicy:{}}
export function csp<P extends Source | undefined,R extends Source | undefined>(
  options:Settings & RequiredSource & {policy?:P,reportOnlyPolicy?:R} &
    ([InvalidPolicy<P | R>] extends [never] ? unknown : never)
): Middleware<{key:typeof CspNonce,value:string}>

export {}
