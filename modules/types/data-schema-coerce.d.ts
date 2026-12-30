import type {Schema} from './data-schema.js'
/** String input is bounded at 4096 UTF-16 code units before trimming. */
export declare function bigint(): Schema<unknown, bigint>
export declare function boolean(): Schema<unknown, boolean>
export declare function date(): Schema<unknown, Date>
export declare function number(): Schema<unknown, number>
export declare function string(): Schema<unknown, string>

export {}
