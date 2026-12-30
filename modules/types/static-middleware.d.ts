import type {Middleware} from './package-router.js'
import type {FileResponseOptions} from './response-file.js'

type AcceptRangesFunction = (file: File) => boolean

export interface StaticFilesOptions extends Omit<FileResponseOptions, 'acceptRanges'> {
  /** Receives the requested pathname without leading slashes, with escapes intact. */
  filter?: (path: string) => boolean
  /** Override the default range policy for non-compressible files. */
  acceptRanges?: boolean | AcceptRangesFunction
  /** Try index.html then index.htm by default. False disables index lookup. */
  index?: boolean | string[]
  /** Explicitly enable directory listings when no index file is found. */
  listFiles?: boolean
}

/**
 * Serve GET and HEAD requests under an application-controlled directory.
 * Keep untrusted writers and secrets outside the tree. The filter acts on
 * request paths, not listing entries or resolved aliases. Canonical index and
 * file paths must stay under the root. Listings keep links on the same origin
 * and suppress metadata for links that leave the tree.
 */
export declare function staticFiles(root: string, options?: StaticFilesOptions): Middleware
export {}
