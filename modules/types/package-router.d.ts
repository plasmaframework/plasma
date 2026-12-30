import type {MatchParams as RouteParams} from './route-match.js'
import type {RoutePattern} from './route-pattern.js'
import type {RouterTypes} from './package.js'
/**
 * For a project comparing legacy declarations, augment RouterTypes in
 * 'plasma' with routerDeclarations: 'remix-3.5.0'. That setting affects
 * all declarations in the TS program. It can promise numeric captures
 * that do not exist and hide missing values in a union of context keys.
 * It has no effect on dispatch or runtime validation.
 */
export type {RouterTypes}
type LegacyDeclarations = RouterTypes extends {routerDeclarations:'remix-3.5.0'} ? true : false

export interface ContextKey<V> {defaultValue?: V}
export function createContextKey<V>(): ContextKey<V>
export function createContextKey<V>(value: V): ContextKey<V> & {defaultValue: V}
export interface ContextEntry<K extends object=object,V=unknown> {key: K, value: V, property?: string}
export type ContextEntries = readonly ContextEntry[]
export type AnyParams = Record<string,string>
type Entry = ContextEntry
type Entries = ContextEntries
type Params = Record<string, any>
type Value<K> = K extends {defaultValue?: infer V} ? V : K extends {prototype: infer V} ? V : never
// A default belongs to an individual key. If the caller has a union of keys,
// an unset key without a default can still yield undefined.
type Read<E extends Entries,K> = LegacyDeclarations extends true
  ? Lookup<E,K> : K extends unknown ? Lookup<E,K> : never
type DefaultOf<K> = K extends {defaultValue:infer V} ? V : never
type LegacyFallback<K> = [DefaultOf<K>] extends [never] ? Value<K> | undefined : DefaultOf<K>
type Lookup<E extends Entries,K> = E extends readonly [...infer Rest extends Entries, infer Last extends Entry]
  ? [K, Last['key']] extends [Last['key'], K] ? Last['value'] : Lookup<Rest,K>
  : LegacyDeclarations extends true ? LegacyFallback<K>
  : K extends {defaultValue: infer D} ? D : Value<K> | undefined
type Installed<E extends Entries> = E extends readonly [...infer Rest extends Entries, infer Last extends Entry]
  ? Last extends {property: infer Key extends string}
    ? string extends Key ? Installed<Rest> : Omit<Installed<Rest>, Key> & {readonly [K in Key]: Last['value']}
    : Installed<Rest>
  : {}
declare const shape: unique symbol
export class RequestContext<P extends Params = {}, E extends Entries = []> {
  constructor(request: Request)
  readonly [shape]?: [P, E]
  request: Request
  method: string
  headers: Headers
  url: URL
  get router(): Router<RequestContext<any,E>>
  set router(value:Router<any>)
  params: P
  get get(): <K extends object>(key:K)=>Read<E,K>
  get has(): (key:object)=>boolean
  get set(): <K extends object>(key:K,value:Value<K>,options?:{property:string})=>void
}
type Context = RequestContext<any, any>
type Shape<P extends Params=Params,E extends Entries=Entries> = {readonly [shape]?:[P,E]}
type EntriesOf<C> = C extends Shape<Params,infer E> ? E : []
type ParamsOf<C> = C extends Shape<infer P,Entries> ? P : {}
type Bound<P extends Params, E extends Entries> = RequestContext<P, E> & Installed<E>
export type ContextWithEntries<C, E extends Entries> = C extends Shape ?
  Bound<ParamsOf<C>, [...EntriesOf<C>, ...E]> : never
export type ContextWithEntry<C, E extends Entry> = ContextWithEntries<C, [E]>

export type ContextValue<K> = Value<K>
export type GetContextValue<C,K extends object> = Read<EntriesOf<C>,K>
type Combined<L,R> = Omit<L,keyof R> & {
  [K in keyof R]: K extends keyof L ? undefined extends R[K] ? L[K] | Exclude<R[K],undefined> : R[K] : R[K]
}
export type ContextWithParams<C,P extends Params> = C extends Shape ?
  Bound<Combined<ParamsOf<C>,P>,EntriesOf<C>> : Bound<P,[]>
export const RequestMethods: readonly ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']
export type RequestMethod = typeof RequestMethods[number]
export function isRequestMethod(method:string): method is RequestMethod
export type NextFunction = () => Promise<Response>
export type RequestHandler<C extends Context=RequestContext> = (context:C) => Response | Promise<Response>
type Transform = Entry | Entries | (<C extends Context>(context:C)=>Context)
declare const adds: unique symbol
export type Middleware<T extends Transform=readonly []> =
  ((context:RequestContext<any>,next:NextFunction)=>Response|Promise<Response>) & {readonly [adds]?:T}
type Stack = readonly Middleware<Transform>[]
type Apply<C extends Context,T> = T extends Entries ? ContextWithEntries<C,T> :
  T extends Entry ? ContextWithEntry<C,T> :
  T extends (<I extends C>(input:I)=>infer O extends Context) ? O : C
type Step<C extends Context,M> = M extends Middleware<infer T> ? Apply<C,T> : C
export type MiddlewareContext<S extends Stack,C extends Context=RequestContext> =
  S extends readonly [infer First,...infer Rest extends Stack] ? MiddlewareContext<Rest,Step<C,First>> :
  S extends readonly [...infer Init extends Stack,infer Last] ? Step<MiddlewareContext<Init,C>,Last> : C
export function createMiddleware<const S extends Stack>(...stack:S):S

type Default = RouterTypes extends {context: infer C extends Context} ? C : RequestContext
export type AsyncRequestContext = Bound<Record<string, string>, EntriesOf<Default>>

type Pattern<S extends string=string> = RoutePattern<S> | {
  readonly source:NoInfer<S>
  readonly _parts:{readonly pathname:{readonly tokens:readonly unknown[]}}
  toString():string
  toJSON():{protocol:string, hostname:string, port:string, pathname:string, search:string}
}
type Method = RequestMethod|'ANY'
type Descriptor<S extends string=string,M extends Method=Method> =
  {readonly method?:M, readonly pattern:S|Pattern<S>}
type Route<S extends string=string,M extends Method=Method> = S | Pattern<S> | Descriptor<S,M>
interface RouteMap { readonly [key:string]:Route | RouteMap }
interface RegisteredMap { readonly [key:string]:Descriptor | RegisteredMap }
type Source<R> = R extends string ? R : R extends {pattern:infer P} ? Source<P> : R extends RoutePattern<infer S> ? S : R extends Pattern<infer S> ? S : never

type HandlerContext<R extends Route,C extends Context> = ContextWithParams<C,RouteParams<Source<R>>>
type Handler<C extends Context> = RequestHandler<C>
export type Action<R extends Route,C extends Context=Default,S extends Stack=Stack> =
  Handler<HandlerContext<R,C>> | {
    middleware?:readonly [...S]
    handler:Handler<MiddlewareContext<S,HandlerContext<R,C>>>
  }
type LeafKeys<R> = {[K in keyof R]:R[K] extends Route ? K : never}[keyof R]
type Stacks<R> = {[K in LeafKeys<R>]:Stack}
type Leaf<R,K,C extends Context,M> = K extends keyof R ?
  R[K] extends Route ? Action<R[K],C,M extends Stack ? M : Stack> : never : never
// Infer each middleware tuple from its own action before checking the
// handler. A partial explicit tuple map cannot make other actions optional.
type Actions<R,C extends Context,M> = R extends unknown ? {
  [K in keyof M]: Leaf<R,K,C,M[K]>
} & {
  [K in Exclude<LeafKeys<R>,keyof M>]: Leaf<R,K,C,unknown>
} : never
export type Controller<R extends RouteMap,C extends Context=Default,S extends Stack=Stack,M=Stacks<R>> = {
  middleware?:readonly [...S]
  actions: Actions<R,MiddlewareContext<S,C>,M>
}
export function createAction<const R extends Route,C extends Context=Default,const S extends Stack=Stack>(
  route:R,action:Action<R,C,S>
):Action<R,C,S>
export function createController<const R extends RouteMap,C extends Context=Default,const S extends Stack=Stack,const M=Stacks<R>>(
  routes:R,controller:Controller<R,C,S,M>
):Controller<R,C,S,M>

export interface RouteEntry {
  pattern:Pattern
  handler:RequestHandler<any>
  method:Method
  middleware:Middleware<Transform>[]|undefined
}
export type MatchData=RouteEntry
interface CaptureRange {type:':'|'*'; name:string; value:string; begin:number; end:number}
interface Hit {
  data:RouteEntry
  url:URL
  pattern:Pattern
  params:Record<string,string|undefined>
  paramsMeta:{hostname:CaptureRange[],pathname:CaptureRange[]}
}
interface Matcher {
  readonly ignoreCase:boolean
  add(pattern:string|Pattern,data:RouteEntry):void
  match(url:string|URL,options?:{baseURL?:string|URL}):Hit|null
  matchAll(url:string|URL,options?:{baseURL?:string|URL}):Hit[]
}
// A separately typed handler may require values provided by the router
// or by its own middleware. Exclude the recursive router and metadata.
type Supplies<C> = Omit<C, 'router' | typeof shape>
type Compatible<C extends Context,A extends Context,S extends Stack> =
  [C] extends [A] ? unknown :
  Supplies<C> extends Supplies<A> ? unknown :
  Supplies<MiddlewareContext<S,C>> extends Supplies<A> ? unknown : never
type Verb<C extends Context,M extends RequestMethod> =
  <P extends string,A extends Context=C,const S extends Stack=Stack>(
    target:Route<P,M|'ANY'>,action:Action<P,A,S> & Compatible<C,A,S>
  )=>void
declare const routeContext:unique symbol
export interface RouteBuilder<C extends Context=RequestContext> {
  readonly [routeContext]?:C
  route<M extends Method,P extends string,A extends Context=C,const S extends Stack=Stack>(
    method:M,target:Route<P,M|'ANY'>,action:Action<P,A,S> & Compatible<C,A,S>):void
  // The fourth type argument describes per-action middleware. A single
  // route accepts it in the same position, but has no controller actions.
  map<const R extends Route,A extends Context=C,const S extends Stack=Stack,const _M=never>(
    target:R,action:Action<R,A,S> & Compatible<C,A,S>):void
  map<const R extends RegisteredMap,A extends Context=C,const S extends Stack=Stack,const M=Stacks<R>>(
    routes:R,controller:Controller<R,A,S,M> & Compatible<C,A,S>):void
  mount<const R extends string|Pattern>(prefix:R,installer:RouteInstaller<HandlerContext<R,C>>):void
  get:Verb<C,'GET'>
  head:Verb<C,'HEAD'>
  post:Verb<C,'POST'>
  put:Verb<C,'PUT'>
  patch:Verb<C,'PATCH'>
  delete:Verb<C,'DELETE'>
  options:Verb<C,'OPTIONS'>
}
export type RouteInstaller<C extends Context=RequestContext> = (builder:RouteBuilder<C>)=>void
export type RouterContext<B extends RouteBuilder<any>> = B extends RouteBuilder<infer C> ? C : never
export interface RouterOptions<C extends Context=RequestContext,S extends Stack=Stack> {
  /**
   * Use only for trusted legacy routes. This router and its mounts accept
   * inherited enumerable routes with own actions. An escaped slash can
   * also select a static route for a literal slash. Direct dispatch checks
   * the signal on a synchronously replaced request, which can disconnect
   * cancellation from the caller. Middleware still uses its input signal.
   */
  compatibility?:'remix-3.5.0'
  matcher?:Matcher
  middleware?:readonly [...S]
  defaultHandler?:RequestHandler<MiddlewareContext<S,C>>
}
export interface Router<C extends Context=RequestContext> extends RouteBuilder<C> {
  fetch(input:string|URL|Request,init?:RequestInit):Promise<Response>
}
export function createRouter<C extends Context=RequestContext,const S extends Stack=Stack>(
  options?:RouterOptions<C,S>
):Router<MiddlewareContext<S,C>>

export {}
