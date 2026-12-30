import type {RequestMethod} from './package-router.js'
import type {RoutePattern} from './route-pattern.js'
import type {CreateHrefArgs} from './route-href.js'
import type {JoinPatterns} from './route-join.js'

export {RequestMethods, type RequestMethod} from './package-router.js'
export const RequestBodyMethods: readonly ['POST','PUT','PATCH','DELETE','OPTIONS']
export type RequestBodyMethod = typeof RequestBodyMethods[number]

type Method = RequestMethod | 'ANY'
type Input<S extends string=string> = S | RoutePattern<S>
type Source<T> = T extends string ? T : T extends RoutePattern<infer S> ? S : never

export class Route<M extends Method = Method, S extends string = string> {
  readonly method: M | 'ANY'
  readonly pattern: RoutePattern<S>
  constructor(method: M | 'ANY', pattern: Input<S>)
  href(...args: CreateHrefArgs<S>): string
}
export type BuildRoute<M extends Method, P extends Input> =
  P extends unknown ? Route<M, Source<P>> : never
export type RouteDef<S extends string=string> =
  Input<S> | {method?: RequestMethod, pattern: Input<S>}
export interface RouteDefs { [key: string]: Route | RouteDef | RouteDefs }
export interface RouteMap<S extends string=string> { [key: string]: Route<Method,S> | RouteMap<S> }

type Mounted<B extends string, V> =
  V extends Route<infer M, infer S> ? Route<M,JoinPatterns<B,S>> :
  V extends Input ? Route<'ANY',JoinPatterns<B,Source<V>>> :
  V extends {method:infer M extends Method,pattern:infer P extends Input} ?
    Route<M,JoinPatterns<B,Source<P>>> :
  V extends RouteDef ? never :
  V extends RouteDefs ? Tree<B,V> : never
type Tree<B extends string,D> = {-readonly [K in keyof D]: Mounted<B,D[K]>}

export function createRoutes<const D extends RouteDefs>(defs: D): Tree<'/',D>
export function createRoutes<B extends string,const D extends RouteDefs>(base: Input<B>,defs: D): Tree<B,D>
type Factory<M extends RequestMethod> = <S extends string>(pattern: Input<S>) => Route<M,S>
export const createDeleteRoute: Factory<'DELETE'>
export const createGetRoute: Factory<'GET'>
export const createHeadRoute: Factory<'HEAD'>
export const createOptionsRoute: Factory<'OPTIONS'>
export const createPatchRoute: Factory<'PATCH'>
export const createPostRoute: Factory<'POST'>
export const createPutRoute: Factory<'PUT'>

type DisplayName<O,K extends string> = O extends {names: Record<K,infer N extends string>} ? N : K
export interface FormOptions {
  formMethod?: RequestMethod
  names?: {index?: string, action?: string}
}
type Form<B extends string,O> = {
  [K in 'index'|'action' as DisplayName<O,K>]: Route<
    K extends 'index' ? 'GET' : O extends {formMethod:infer M extends RequestMethod} ? M : 'POST',
    JoinPatterns<B,'/'>
  >
}
export function createFormRoutes<B extends string,const O extends FormOptions>(
  pattern: Input<B>, options?: O
): Form<B,O>

export type ResourceMethod = 'new' | 'show' | 'create' | 'edit' | 'update' | 'destroy'
export type ResourcesMethod = ResourceMethod | 'index'
type Options<K extends string> = {names?: Partial<Record<K,string>>} &
  ({only?: K[], exclude?: never} | {only?: never, exclude?: K[]})
export type ResourceOptions = Options<ResourceMethod>
export type ResourcesOptions = Options<ResourcesMethod> & {param?: string}
type Chosen<O,K> = O extends {only:readonly (infer A)[]} ? Extract<K,A> :
  O extends {exclude:readonly (infer A)[]} ? Exclude<K,A> : K
type Verb<K> = K extends 'create' ? 'POST' : K extends 'update' ? 'PUT' : K extends 'destroy' ? 'DELETE' : 'GET'
type Path<K,Member extends string> = K extends 'create'|'index' ? '/' :
  K extends 'new' ? '/new' : K extends 'edit' ? `${Member}/edit` : Member extends '' ? '/' : Member
type Actions<B extends string,O,K extends ResourcesMethod,Member extends string> = {
  [A in Chosen<O,K> as DisplayName<O,A>]: Route<Verb<A>,JoinPatterns<B,Path<A,Member>>>
}
export function createResourceRoutes<B extends string,const O extends ResourceOptions>(
  base: Input<B>,options?: O
): Actions<B,O,ResourceMethod,''>
export function createResourcesRoutes<B extends string,const O extends ResourcesOptions>(
  base: Input<B>,options?: O
): Actions<B,O,ResourcesMethod,`/:${O extends {param:infer P extends string} ? P : 'id'}`>

export {
  createRoutes as route, createFormRoutes as form, createResourceRoutes as resource,
  createResourcesRoutes as resources, createGetRoute as get, createPutRoute as put,
  createPostRoute as post, createPatchRoute as patch, createDeleteRoute as del,
  createHeadRoute as head, createOptionsRoute as options
}

export {}
