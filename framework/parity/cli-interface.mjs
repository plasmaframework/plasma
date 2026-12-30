import {runRemix} from 'remix/cli'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {stripVTControlCharacters} from 'node:util'

const commands=['assets','db','new','doctor','routes','test','completion','version']
const calls=[[],['--'],['help'],['--help'],['-h'],['--no-color','help'],['--','--','--version'],
  ['-v'],['version'],['--version'],['version','--no-color'],['version','extra'],
  ['--config'],['--config='],['help','bad'],['unknown'],['completion'],['completion','fish'],
  ['completion','bash'],['completion','zsh'],['--no-color','--config','sample.json','--version'],
  ...commands.flatMap(cmd=>[[cmd,'--help'],['help',cmd],[cmd,'-h','--no-color']])]
const cwd=mkdtempSync(join(tmpdir(),'cli-'))
const rows=[]
try{
  for(const argv of calls){
    let stdout='',stderr=''
    const out=process.stdout.write,err=process.stderr.write
    let code
    try{
      process.stdout.write=chunk=>{stdout+=chunk;return true}
      process.stderr.write=chunk=>{stderr+=chunk;return true}
      code=await runRemix(argv,{cwd,remixVersion:'2.3.4-local'})
    }finally{process.stdout.write=out;process.stderr.write=err}
    rows.push({argv,code,stdout:!!stdout,stderr:!!stderr,version:stdout.trim()==='2.3.4-local',
      colour:stripVTControlCharacters(stdout+stderr)!==stdout+stderr})
  }
}finally{rmSync(cwd,{recursive:true,force:true})}
const {getCompletionResult}=await import('./node_modules/@remix-run/cli/dist/lib/completion.js')
const completions=['a','c','v','--','--config ','--config=some','--no-color --','help ve',
  'db m','db s','db w','completion ','completion b','completion z','assets ','assets i',
  'assets inspect ','assets inspect chart','assets inspect --','new ','version --','db rollback --d',
  'version --h','-v','--config x ve','--no-color ve','unknown '].map(input=>{
    const words=['remix',...input.split(' ')]
    const result=getCompletionResult(words,words.length-1)
    return {words:words.slice(1),lines:['mode:'+result.mode,...(result.values??[])]}
  })
console.log(JSON.stringify({rows,completions}))
