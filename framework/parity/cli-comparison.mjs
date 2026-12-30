// Allow explicit --node calls only in a comparison process and its children.
// Plasma never locates an interpreter from a project or its configuration.
import {fileURLToPath} from 'node:url'
process.env.PLASMA_PARITY_NODE = process.execPath
process.env.PLASMA_PARITY_PROJECT = fileURLToPath(new URL('./project-host.mjs', import.meta.url))
