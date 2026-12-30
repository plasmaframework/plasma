// A Windows npm.cmd cannot be passed to execFile with shell:false. Run the
// official Node distribution's npm CLI directly, even in paths with spaces.
// Keep package and cache names as separate arguments on every platform.
import {execFileSync} from 'node:child_process'
import {dirname,join} from 'node:path'

export function npmCommand(args){
  if(process.platform!=='win32')return ['npm',args]
  const cli=join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js')
  return [process.execPath,[cli,...args]]
}

export function execNpm(args,options){
  return execFileSync(...npmCommand(args),options)
}
