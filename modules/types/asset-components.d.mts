interface LoadContext {
  conditions: string[]
  format: string | null | undefined
  importAttributes: Record<string, string | undefined>
  moduleUrl?: string
}

type HalfPrecision = typeof globalThis extends { Float16Array: { prototype: infer T } } ? T : never
interface LoadResult {
  format: string | null | undefined
  shortCircuit?: boolean
  source?: string | ArrayBuffer | Uint8Array | Uint8ClampedArray | Uint16Array | Uint32Array |
    Int8Array | Int16Array | Int32Array | BigUint64Array | BigInt64Array | HalfPrecision | Float32Array | Float64Array
}

/** Instrument eligible browser modules, leaving other loader results intact. */
export function componentHmr(): (
  url: string, context: LoadContext,
  next: (url: string, context?: Partial<LoadContext>) => LoadResult
) => LoadResult

export {}
