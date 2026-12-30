export {loadConfig} from './cli-config.js'
export type {
  RemixAssetsConfig,RemixConfig,RemixDbAdapterConfig,RemixDbCommandConfig,RemixDbString,
  RemixDoctorCommandConfig,RemixTestCommandConfig
} from './cli-config.js'
export interface RunRemixOptions {
  cwd?:string
  /** Trusted TypeScript workspaces only. Routes and doctor load app/routes.ts
   * in a fresh Node worker. The new --force command replaces template files. */
  compatibility?: 'remix-3.5.0'
  remixVersion?:string
  /** Supply a trusted foreign project to the compatibility inspector.
   * Native Blood inspection does not call these methods. */
  project?: {
    /** Return the module namespace for the selected app/routes.ts. */
    loadRoutes(file: URL): { routes: unknown } | PromiseLike<{ routes: unknown }>
    /** For doctor only. Report the installed dependency and engine check.
     * Use null when the declared engine range cannot be evaluated. */
    environment?(file: URL, range: string):
      | { installed: boolean, version: string, supported: boolean | null }
      | PromiseLike<{ installed: boolean, version: string, supported: boolean | null }>
  }
}
/** Execute the installed CLI in a trusted project. Resolves to a process exit code. */
export declare function runRemix(argv?:string[],options?:RunRemixOptions):Promise<number>

export {}
