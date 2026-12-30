import type {FileStorage} from './file-storage.js'
import type {LazyFile} from './lazy-file.js'

/**
 * Use a private, application-owned directory outside the public web root.
 * Keys are well-formed Unicode strings. Their SHA-256 hashes determine the
 * paths. Listings use filesystem order and opaque cursors, with 32 entries
 * per page by default. Use a positive limit to advance a cursor.
 *
 * Staging a replacement preserves the previous entry during an upload.
 * Publication uses separate atomic data and metadata renames. If only the
 * first succeeds, new bytes remain with the old metadata or, for a new
 * key, no metadata. Fresh files use mode 0600 subject to the process umask.
 * Replacements preserve existing POSIX mode bits. Coordinate external
 * writers and finish reading lazy files before replacing or removing them.
 */
export declare function createFsFileStorage(directory: string): FileStorage<LazyFile>

export {}
