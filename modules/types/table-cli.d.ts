import type {Database} from './table-database.js'
import type {Migrations,Seed} from './table-migrations.js'

type Journal = {migrations:Migrations,journalTable?:string}
type Bounds = {step?:number,to?:never}|{step?:never,to:string}
export type RunRemixDbOptions = {db:Database} & (
  | Journal & {command:'migrate',to?:string}
  | Journal & Bounds & {command:'rollback',dryRun?:boolean}
  | Journal & {command:'status'}
  | Journal & {command:'reset',seed?:Seed}
  | {command:'seed',seed:Seed}
  | {command:'wipe'}
)
/** Pass a trusted command explicitly. Both wipe and reset destroy data. */
export declare function runRemixDb(options:RunRemixDbOptions):Promise<number>
export {}
