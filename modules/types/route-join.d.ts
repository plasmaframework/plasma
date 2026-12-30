import type {RoutePattern} from './route-pattern.js'
import type {Parts, RouteParams} from './route-scanner.js'

// Literal escapes disappear when the parser serialises host and path tokens.
// The query keeps its original spelling.
type Decode<S extends string> = S extends `${infer L}\\${infer R}`
  ? R extends `${infer Char}${infer Tail}` ? `${L}${Char}${Decode<Tail>}` : never : S
type Components = [scheme: string, host: string, port: string, path: string, query: string]
type PickField<A extends string,B extends string> = B extends '' ? A : B
type Origin<S extends string,H extends string,P extends string> =
  `${S}${H}${P}` extends '' ? '' : `${S}://${Decode<H>}${P}`
type Separator<S extends string> = S extends `(${infer T}` ? Separator<T> : S extends `/${string}` ? '' : '/'
type Append<A extends string,B extends string> =
  A extends '' ? B : B extends '' ? A :
  `${A extends `${infer T}/` ? T : A}${B extends '/' ? '' : `${Separator<B>}${B}`}`
type Query<A extends string,B extends string> =
  A extends '' ? B : B extends `?${infer T}` ? `${A}&${T}` : A
type Join<A extends Components,B extends Components,P extends string=Append<A[3],B[3]>> =
  `${Origin<PickField<A[0],B[0]>,PickField<A[1],B[1]>,PickField<A[2],B[2]>>}${Separator<P>}${Decode<P>}${Query<A[4],B[4]>}`
export type JoinPatterns<A extends string,B extends string> = string extends A|B ? string :
  A extends unknown ? B extends unknown ?
    [RouteParams<A> & RouteParams<B>] extends [never] ? never : Join<Parts<A>,Parts<B>>
  : never : never
export function joinPatterns<A extends string,B extends string>(
  base: A | RoutePattern<A>, next: B | RoutePattern<B>
): RoutePattern<JoinPatterns<A,B>>

export {}
