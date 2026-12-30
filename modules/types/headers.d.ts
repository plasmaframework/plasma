import type {Accept, AcceptInit} from './header-accept.js'
import type {AcceptEncoding, AcceptEncodingInit} from './header-accept-encoding.js'
import type {AcceptLanguage, AcceptLanguageInit} from './header-accept-language.js'
import type {CacheControl, CacheControlInit} from './header-cache-control.js'
import type {ContentDisposition, ContentDispositionInit} from './header-content-disposition.js'
import type {ContentRange, ContentRangeInit} from './header-content-range.js'
import type {ContentType, ContentTypeInit} from './header-content-type.js'
import type {Cookie, CookieInit} from './header-cookie.js'
import type {IfMatch, IfMatchInit} from './header-if-match.js'
import type {IfNoneMatch, IfNoneMatchInit} from './header-if-none-match.js'
import type {IfRange} from './header-if-range.js'
import type {Range, RangeInit} from './header-range.js'
import type {Vary, VaryInit} from './header-vary.js'
import type {SetCookie, SetCookieInit} from './header-set-cookie.js'

export * from './header-accept.js'
export * from './header-accept-encoding.js'
export * from './header-accept-language.js'
export * from './header-cache-control.js'
export * from './header-content-disposition.js'
export * from './header-content-range.js'
export * from './header-content-security-policy.js'
export * from './header-content-type.js'
export * from './header-cookie.js'
export * from './header-if-match.js'
export * from './header-if-none-match.js'
export * from './header-if-range.js'
export * from './header-range.js'
export * from './header-raw-headers.js'
export * from './header-set-cookie.js'
export * from './header-vary.js'
export {SuperHeaders as default}

type CookieValue = string | SetCookieInit
type ResponseCookies = SetCookie[] & {
  push(...values: CookieValue[]): number
  unshift(...values: CookieValue[]): number
  splice(start: number, deleteCount?: number, ...items: CookieValue[]): SetCookie[]
  fill(value: CookieValue, start?: number, end?: number): ResponseCookies
}

export interface SuperHeadersPropertyInit {
  accept?: string | AcceptInit | null
  acceptCharset?: string | readonly string[] | null
  acceptEncoding?: string | AcceptEncodingInit | null
  acceptLanguage?: string | AcceptLanguageInit | null
  acceptPatch?: string | readonly string[] | null
  acceptPost?: string | readonly string[] | null
  acceptRanges?: string | readonly string[] | null
  accessControlAllowCredentials?: string | null
  accessControlAllowHeaders?: string | readonly string[] | null
  accessControlAllowMethods?: string | readonly string[] | null
  accessControlAllowOrigin?: string | null
  accessControlExposeHeaders?: string | readonly string[] | null
  accessControlMaxAge?: string | number | null
  accessControlRequestHeaders?: string | readonly string[] | null
  accessControlRequestMethod?: string | null
  age?: string | number | null
  allow?: string | readonly string[] | null
  authorization?: string | null
  cacheControl?: string | CacheControlInit | null
  connection?: string | readonly string[] | null
  contentDisposition?: string | ContentDispositionInit | null
  contentEncoding?: string | readonly string[] | null
  contentLanguage?: string | readonly string[] | null
  contentLength?: string | number | null
  contentLocation?: string | null
  contentRange?: string | ContentRangeInit | null
  contentSecurityPolicy?: string | null
  contentSecurityPolicyReportOnly?: string | null
  contentType?: string | ContentTypeInit | null
  cookie?: string | CookieInit | null
  crossOriginEmbedderPolicy?: string | null
  crossOriginEmbedderPolicyReportOnly?: string | null
  crossOriginOpenerPolicy?: string | null
  crossOriginOpenerPolicyReportOnly?: string | null
  crossOriginResourcePolicy?: string | null
  date?: string | number | Date | null
  etag?: string | null
  expect?: string | null
  expires?: string | number | Date | null
  forwarded?: string | null
  from?: string | null
  host?: string | null
  idempotencyKey?: string | null
  ifMatch?: string | string[] | IfMatchInit | null
  ifModifiedSince?: string | number | Date | null
  ifNoneMatch?: string | string[] | IfNoneMatchInit | null
  ifRange?: string | Date | null
  ifUnmodifiedSince?: string | number | Date | null
  keepAlive?: string | null
  lastModified?: string | number | Date | null
  link?: string | readonly string[] | null
  location?: string | null
  maxForwards?: string | number | null
  origin?: string | null
  permissionsPolicy?: string | readonly string[] | null
  pragma?: string | readonly string[] | null
  prefer?: string | readonly string[] | null
  preferenceApplied?: string | readonly string[] | null
  range?: string | RangeInit | null
  referer?: string | null
  referrerPolicy?: string | null
  refresh?: string | null
  retryAfter?: string | null
  server?: string | null
  setCookie?: CookieValue | readonly CookieValue[] | null
  strictTransportSecurity?: string | null
  traceparent?: string | null
  tracestate?: string | readonly string[] | null
  upgradeInsecureRequests?: string | number | null
  userAgent?: string | null
  vary?: string | string[] | VaryInit | null
  via?: string | readonly string[] | null
  wwwAuthenticate?: string | readonly string[] | null
  xContentTypeOptions?: string | null
  xForwardedFor?: string | readonly string[] | null
  xForwardedHost?: string | null
  xForwardedProto?: string | null
  xFrameOptions?: string | null
  xPoweredBy?: string | null
  xRobotsTag?: string | readonly string[] | null
}

export type SuperHeadersInit = Headers | Iterable<[string, string]> | (SuperHeadersPropertyInit & Record<string, unknown>)

/** A Fetch Headers collection with typed, live views of structured fields. */
export declare class SuperHeaders extends Headers {
  constructor(init?: SuperHeadersInit)
  apply(init: SuperHeadersInit): this
  get accept(): Accept
  set accept(value: SuperHeadersPropertyInit['accept'])
  get acceptCharset(): string | null
  set acceptCharset(value: SuperHeadersPropertyInit['acceptCharset'])
  get acceptEncoding(): AcceptEncoding
  set acceptEncoding(value: SuperHeadersPropertyInit['acceptEncoding'])
  get acceptLanguage(): AcceptLanguage
  set acceptLanguage(value: SuperHeadersPropertyInit['acceptLanguage'])
  get acceptPatch(): string | null
  set acceptPatch(value: SuperHeadersPropertyInit['acceptPatch'])
  get acceptPost(): string | null
  set acceptPost(value: SuperHeadersPropertyInit['acceptPost'])
  get acceptRanges(): string | null
  set acceptRanges(value: SuperHeadersPropertyInit['acceptRanges'])
  get accessControlAllowCredentials(): string | null
  set accessControlAllowCredentials(value: SuperHeadersPropertyInit['accessControlAllowCredentials'])
  get accessControlAllowHeaders(): string | null
  set accessControlAllowHeaders(value: SuperHeadersPropertyInit['accessControlAllowHeaders'])
  get accessControlAllowMethods(): string | null
  set accessControlAllowMethods(value: SuperHeadersPropertyInit['accessControlAllowMethods'])
  get accessControlAllowOrigin(): string | null
  set accessControlAllowOrigin(value: SuperHeadersPropertyInit['accessControlAllowOrigin'])
  get accessControlExposeHeaders(): string | null
  set accessControlExposeHeaders(value: SuperHeadersPropertyInit['accessControlExposeHeaders'])
  get accessControlMaxAge(): number | null
  set accessControlMaxAge(value: SuperHeadersPropertyInit['accessControlMaxAge'])
  get accessControlRequestHeaders(): string | null
  set accessControlRequestHeaders(value: SuperHeadersPropertyInit['accessControlRequestHeaders'])
  get accessControlRequestMethod(): string | null
  set accessControlRequestMethod(value: SuperHeadersPropertyInit['accessControlRequestMethod'])
  get age(): number | null
  set age(value: SuperHeadersPropertyInit['age'])
  get allow(): string | null
  set allow(value: SuperHeadersPropertyInit['allow'])
  get authorization(): string | null
  set authorization(value: SuperHeadersPropertyInit['authorization'])
  get cacheControl(): CacheControl
  set cacheControl(value: SuperHeadersPropertyInit['cacheControl'])
  get connection(): string | null
  set connection(value: SuperHeadersPropertyInit['connection'])
  get contentDisposition(): ContentDisposition
  set contentDisposition(value: SuperHeadersPropertyInit['contentDisposition'])
  get contentEncoding(): string | null
  set contentEncoding(value: SuperHeadersPropertyInit['contentEncoding'])
  get contentLanguage(): string | null
  set contentLanguage(value: SuperHeadersPropertyInit['contentLanguage'])
  get contentLength(): number | null
  set contentLength(value: SuperHeadersPropertyInit['contentLength'])
  get contentLocation(): string | null
  set contentLocation(value: SuperHeadersPropertyInit['contentLocation'])
  get contentRange(): ContentRange
  set contentRange(value: SuperHeadersPropertyInit['contentRange'])
  get contentSecurityPolicy(): string | null
  set contentSecurityPolicy(value: SuperHeadersPropertyInit['contentSecurityPolicy'])
  get contentSecurityPolicyReportOnly(): string | null
  set contentSecurityPolicyReportOnly(value: SuperHeadersPropertyInit['contentSecurityPolicyReportOnly'])
  get contentType(): ContentType
  set contentType(value: SuperHeadersPropertyInit['contentType'])
  get cookie(): Cookie
  set cookie(value: SuperHeadersPropertyInit['cookie'])
  get crossOriginEmbedderPolicy(): string | null
  set crossOriginEmbedderPolicy(value: SuperHeadersPropertyInit['crossOriginEmbedderPolicy'])
  get crossOriginEmbedderPolicyReportOnly(): string | null
  set crossOriginEmbedderPolicyReportOnly(value: SuperHeadersPropertyInit['crossOriginEmbedderPolicyReportOnly'])
  get crossOriginOpenerPolicy(): string | null
  set crossOriginOpenerPolicy(value: SuperHeadersPropertyInit['crossOriginOpenerPolicy'])
  get crossOriginOpenerPolicyReportOnly(): string | null
  set crossOriginOpenerPolicyReportOnly(value: SuperHeadersPropertyInit['crossOriginOpenerPolicyReportOnly'])
  get crossOriginResourcePolicy(): string | null
  set crossOriginResourcePolicy(value: SuperHeadersPropertyInit['crossOriginResourcePolicy'])
  get date(): Date | null
  set date(value: SuperHeadersPropertyInit['date'])
  get etag(): string | null
  set etag(value: SuperHeadersPropertyInit['etag'])
  get expect(): string | null
  set expect(value: SuperHeadersPropertyInit['expect'])
  get expires(): Date | null
  set expires(value: SuperHeadersPropertyInit['expires'])
  get forwarded(): string | null
  set forwarded(value: SuperHeadersPropertyInit['forwarded'])
  get from(): string | null
  set from(value: SuperHeadersPropertyInit['from'])
  get host(): string | null
  set host(value: SuperHeadersPropertyInit['host'])
  get idempotencyKey(): string | null
  set idempotencyKey(value: SuperHeadersPropertyInit['idempotencyKey'])
  get ifMatch(): IfMatch
  set ifMatch(value: SuperHeadersPropertyInit['ifMatch'])
  get ifModifiedSince(): Date | null
  set ifModifiedSince(value: SuperHeadersPropertyInit['ifModifiedSince'])
  get ifNoneMatch(): IfNoneMatch
  set ifNoneMatch(value: SuperHeadersPropertyInit['ifNoneMatch'])
  get ifRange(): IfRange
  set ifRange(value: SuperHeadersPropertyInit['ifRange'])
  get ifUnmodifiedSince(): Date | null
  set ifUnmodifiedSince(value: SuperHeadersPropertyInit['ifUnmodifiedSince'])
  get keepAlive(): string | null
  set keepAlive(value: SuperHeadersPropertyInit['keepAlive'])
  get lastModified(): Date | null
  set lastModified(value: SuperHeadersPropertyInit['lastModified'])
  get link(): string | null
  set link(value: SuperHeadersPropertyInit['link'])
  get location(): string | null
  set location(value: SuperHeadersPropertyInit['location'])
  get maxForwards(): number | null
  set maxForwards(value: SuperHeadersPropertyInit['maxForwards'])
  get origin(): string | null
  set origin(value: SuperHeadersPropertyInit['origin'])
  get permissionsPolicy(): string | null
  set permissionsPolicy(value: SuperHeadersPropertyInit['permissionsPolicy'])
  get pragma(): string | null
  set pragma(value: SuperHeadersPropertyInit['pragma'])
  get prefer(): string | null
  set prefer(value: SuperHeadersPropertyInit['prefer'])
  get preferenceApplied(): string | null
  set preferenceApplied(value: SuperHeadersPropertyInit['preferenceApplied'])
  get range(): Range
  set range(value: SuperHeadersPropertyInit['range'])
  get referer(): string | null
  set referer(value: SuperHeadersPropertyInit['referer'])
  get referrerPolicy(): string | null
  set referrerPolicy(value: SuperHeadersPropertyInit['referrerPolicy'])
  get refresh(): string | null
  set refresh(value: SuperHeadersPropertyInit['refresh'])
  get retryAfter(): string | null
  set retryAfter(value: SuperHeadersPropertyInit['retryAfter'])
  get server(): string | null
  set server(value: SuperHeadersPropertyInit['server'])
  get setCookie(): ResponseCookies
  set setCookie(value: SuperHeadersPropertyInit['setCookie'])
  get strictTransportSecurity(): string | null
  set strictTransportSecurity(value: SuperHeadersPropertyInit['strictTransportSecurity'])
  get traceparent(): string | null
  set traceparent(value: SuperHeadersPropertyInit['traceparent'])
  get tracestate(): string | null
  set tracestate(value: SuperHeadersPropertyInit['tracestate'])
  get upgradeInsecureRequests(): number | null
  set upgradeInsecureRequests(value: SuperHeadersPropertyInit['upgradeInsecureRequests'])
  get userAgent(): string | null
  set userAgent(value: SuperHeadersPropertyInit['userAgent'])
  get vary(): Vary
  set vary(value: SuperHeadersPropertyInit['vary'])
  get via(): string | null
  set via(value: SuperHeadersPropertyInit['via'])
  get wwwAuthenticate(): string | null
  set wwwAuthenticate(value: SuperHeadersPropertyInit['wwwAuthenticate'])
  get xContentTypeOptions(): string | null
  set xContentTypeOptions(value: SuperHeadersPropertyInit['xContentTypeOptions'])
  get xForwardedFor(): string | null
  set xForwardedFor(value: SuperHeadersPropertyInit['xForwardedFor'])
  get xForwardedHost(): string | null
  set xForwardedHost(value: SuperHeadersPropertyInit['xForwardedHost'])
  get xForwardedProto(): string | null
  set xForwardedProto(value: SuperHeadersPropertyInit['xForwardedProto'])
  get xFrameOptions(): string | null
  set xFrameOptions(value: SuperHeadersPropertyInit['xFrameOptions'])
  get xPoweredBy(): string | null
  set xPoweredBy(value: SuperHeadersPropertyInit['xPoweredBy'])
  get xRobotsTag(): string | null
  set xRobotsTag(value: SuperHeadersPropertyInit['xRobotsTag'])
}
export {}
