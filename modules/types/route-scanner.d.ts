import type {RouterTypes} from './package.js'
type LegacyDeclarations = RouterTypes extends {routerDeclarations:'remix-3.5.0'} ? true : false

// Capture identifiers use the same ASCII alphabet in host and path.
// Bound static analysis for generated declarations and retain an index
// signature for route strings known only at runtime.
type Lower = 'a'|'b'|'c'|'d'|'e'|'f'|'g'|'h'|'i'|'j'|'k'|'l'|'m'|
  'n'|'o'|'p'|'q'|'r'|'s'|'t'|'u'|'v'|'w'|'x'|'y'|'z'
type Digit = '0'|'1'|'2'|'3'|'4'|'5'|'6'|'7'|'8'|'9'
// An initial digit is a literal after '*' and is invalid after ':'.
type Head = Lower | Uppercase<Lower> | '_' | '$' | (LegacyDeclarations extends true ? Digit : never)
type Name<S extends string,K extends string=''> =
  S extends `${infer H}${infer T}` ? H extends Head | (K extends '' ? never : Digit)
    ? Name<T,`${K}${H}`> : [K,S] : [K,S]
type Dynamic = Record<string,string|undefined>
type Token = ':'|'*'|''
type AllowsText<P extends Token,L extends string,Sep extends string=never> =
  ':' extends P ? L extends '.'|Sep ? true : false : true
type Signature = [structure:string,names:string]
type Scope = [prior:Token, group:Signature, adjacent:Signature|null]
type Append<A,K extends string,D> = A & Record<K extends '' ? '*' : K,D extends [] ? string : string|undefined>
// A skipped optional retains the preceding delimiter check. Keep its
// shape separate from its names to reject ambiguous neighbouring groups.
type Scan<S extends string,Sep extends string,D extends Scope[]=[],P extends Token='',
  A={},G extends Signature=['',''],Prev extends Signature|null=null,N extends 0[]=[]> =
  N['length'] extends 64 ? Dynamic :
  S extends `${infer H}${infer T}` ?
    H extends '(' ? T extends `)${string}` ? never :
      Scan<T,Sep,[[P,G,Prev],...D],P,A,['',''],null,[...N,0]> :
    H extends ')' ? D extends [infer Outer extends Scope,...infer Rest extends Scope[]] ?
      Outer[2] extends [G[0],infer Keys] ? Keys extends G[1] ?
        Close<T,Sep,Outer,Rest,P,A,G,N> : never :
      Close<T,Sep,Outer,Rest,P,A,G,N> : never :
    H extends ':'|'*' ? H extends P ? never :
      Name<T> extends [infer Key extends string,infer Tail extends string] ?
        [H,Key] extends [':',''] ? never :
        Scan<Tail,Sep,D,H,Append<A,Key,D>,[`${G[0]}${H}`,`${G[1]}/${Key}`],null,[...N,0]> : never :
    H extends '\\' ? T extends `${infer L}${infer R}` ?
      AllowsText<P,L> extends false ? never :
      Scan<R,Sep,D,'',A,[`${G[0]}~${L}`,G[1]],null,[...N,0]> : never :
    AllowsText<P,H,Sep> extends false ? never :
    Scan<T,Sep,D,'',A,[`${G[0]}~${H}`,G[1]],null,[...N,0]> :
  D extends [] ? A : never
type Close<T extends string,Sep extends string,Outer extends Scope,D extends Scope[],P extends Token,
  A,G extends Signature,N extends 0[]> =
  Scan<T,Sep,D,Outer[0]|Extract<P,'*'>,A,
    [`${Outer[1][0]}(${G[0]})`,`${Outer[1][1]}${G[1]}`],G,[...N,0]>
type Digits<S extends string> = S extends `${Digit}${infer T}` ? T extends '' ? true : Digits<T> : false
type Host<S extends string,L extends string=''> = S extends `${infer H}:${infer T}` ?
  Digits<T> extends true ? `${L}${H}` extends '' ? never : `${L}${H}` :
  Host<T,`${L}${H}:`> : `${L}${S}`
type Fields<S extends string> = S extends `${infer Scheme}://${infer Rest}` ?
  Scheme extends `${string}/${string}` ? Scan<S,'/'> :
  Scheme extends ''|'http'|'https'|'http(s)' ? Rest extends `${infer H}/${infer P}` ?
    Scan<Host<H>,'.'> & Scan<P,'/'> : Scan<Host<Rest>,'.'> : never :
  Scan<S extends `/${infer Path}` ? Path : S,'/'>
export type RouteParams<S extends string> = string extends S ? Dynamic :
  Fields<S extends `${infer Path}?${string}` ? Path : S>

// A query is opaque during type-level composition. The runtime performs
// URLSearchParams normalisation once it has the concrete values.
type Authority<S extends string,H extends string=''> =
  S extends `${infer Left}:${infer Right}` ? Digits<Right> extends true
    ? [`${H}${Left}`, `:${Right}`] : Authority<Right,`${H}${Left}:`>
    : [`${H}${S}`, '']
type Location<S extends string> =
  S extends `${infer Protocol}://${infer Address}` ?
    Protocol extends `${string}/${string}` ? ['', '', '', S] :
    Address extends `${infer A}/${infer P}` ? [Protocol,...Authority<A>,P] : [Protocol,...Authority<Address>,'']
  : ['', '', '', S extends `/${infer P}` ? P : S]
export type Parts<S extends string> = S extends `${infer L}?${infer R}` ?
  [...Location<L>, `?${R}`] : [...Location<S>, '']
