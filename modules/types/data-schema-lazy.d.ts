import type {Schema, InferInput, InferOutput} from './data-schema.js'
/** Resolve once on first validation. Bound input depth before recursive validation. */
export declare function lazy<S extends Schema<any, any>>(getSchema: () => S): Schema<InferInput<S>, InferOutput<S>>

export {}
