export interface MimeTypeDefinition {
  extensions: string | string[]
  mimeType: string
  charset?: string
  compressible?: boolean
}

/** Register a file extension or path on this module instance. */
export declare function defineMimeType(definition: MimeTypeDefinition): void
export declare function detectMimeType(extension: string): string | undefined
export declare function detectContentType(extension: string): string | undefined
export declare function mimeTypeToContentType(mimeType: string): string
export declare function isCompressibleMimeType(mimeType: string): boolean
export {}
