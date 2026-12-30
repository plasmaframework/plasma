import type {Check} from './data-schema.js'
/** String lengths count UTF-16 code units. */
export declare function minLength(length: number): Check<string>
export declare function maxLength(length: number): Check<string>
export declare function email(): Check<string>
export declare function url(): Check<string>
export declare function min(limit: number): Check<number>
export declare function max(limit: number): Check<number>

export {}
