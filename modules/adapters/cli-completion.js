import {testOption} from './test-options.mjs'

// The shell protocol is data only. Neither project files nor database
// settings participate in suggestions.
const commands='assets completion db doctor help new routes test version'.split(' ')
const migration=['--connection-env','--journal-table','--migrations']
const database=new Map([
  ['migrate',[[],[...migration,'--to']]],
  ['reset',[['--force'],[...migration,'--seed']]],
  ['rollback',[['--dry-run'],[...migration,'--step','--to']]],
  ['seed',[[],['--connection-env','--seed']]],
  ['status',[[],migration]],
  ['wipe',[['--force'],['--connection-env']]]
])
const tests=[
  'browser.echo','no-browser.echo','browser.open','no-browser.open',
  'glob.browser','glob.e2e','glob.exclude','glob.test','concurrency',
  'coverage','no-coverage','coverage.dir','coverage.include','coverage.exclude',
  'coverage.branches','coverage.functions','coverage.lines','coverage.statements',
  'setup','playwrightConfig','project','pool','quiet','no-quiet','only','reporter',
  'type','watch','no-watch'
]
const switches=[],values=[],aliases=new Map(),repeat=new Set()
for(const name of tests){
  const key='--'+name,{type,multiple,short}=testOption(name)
  ;(type==='boolean'?switches:values).push(key)
  if(short)aliases.set('-'+short,key)
  if(multiple)repeat.add(key)
}

function choices(words,index) {
  const prefix=words[index]??''
  const before=words.slice(['plasma','remix'].includes(words[0])?1:0,index)
  const args=[],global=['--config','-h','--help','--no-color']
  const result=options=>'mode:values\n'+options.filter(name=>name.startsWith(prefix)).map(name=>name+'\n').join('')
  const none='mode:none\n',files='mode:files\n',empty=result([])
  const used=new Set()
  const show=(items,root=false)=>result([...items,...global.filter(flag=>!used.has(flag)),...(root?['-v','--version']:[])])
  if(prefix.startsWith('--config='))return files
  for(let i=0;i<before.length;i++){
    const arg=before[i]
    if(arg==='--config'||arg.startsWith('--config=')){
      used.add('--config')
      if(arg==='--config'&&++i>=before.length)return files
    }else if(arg==='--no-color')used.add(arg)
    else if(arg==='-h'||arg==='--help')return empty
    else args.push(arg)
  }
  if(!args.length)return show(commands,true)
  const command=args.shift()
  function simple(options) {
    if(args.some(arg=>!options.includes(arg)))return empty
    return show(options.filter(arg=>!args.includes(arg)))
  }
  switch(command){
    case 'version':return simple([])
    case 'help':return args.length?empty:show(commands)
    case 'completion':return args.length?empty:show(['bash','zsh'])
    case 'assets':
      if(!args.length)return show(['inspect'])
      if(args.length!==1||args[0]!=='inspect')return empty
      return prefix.startsWith('-')?show([]):files
    case 'doctor':return simple(['--fix','--json','--strict','--no-strict'])
    case 'routes':{
      const options=['--json','--table','--no-headers','--verbose']
      if(args.some(arg=>!options.includes(arg)))return empty
      const has=flag=>args.includes(flag)
      return show(options.filter(flag=>!has(flag)&&(
        flag==='--no-headers'?has('--table'):flag==='--json'?!has('--table')&&!has('--verbose'):!has('--json'))))
    }
    case 'new':{
      let target=false
      for(let i=0;i<args.length;i++){
        const arg=args[i]
        if(arg==='--app-name'){
          if(++i===args.length)return none
        }else if(arg!=='--force'){
          if(target||arg.startsWith('-'))return empty
          target=true
          continue
        }
        used.add(arg)
      }
      return !target&&!prefix.startsWith('-')?files:show(['--app-name','--force'].filter(key=>!used.has(key)))
    }
    case 'db':case 'test':break
    default:return empty
  }
  const test=command==='test'
  if(!test&&!args.length)return show([...database.keys()])
  const spec=test?[switches,values]:database.get(args.shift())
  if(!spec)return empty
  const [flags,strings]=spec
  for(let i=0;i<args.length;i++){
    const token=args[i]
    if(test&&token==='--')return files
    if(test&&(!token.startsWith('-')||token==='-'))continue
    let [key]=token.split('='),inline=token.includes('=')
    if(test&&!token.startsWith('--')){
      key=aliases.get(token.slice(0,2))
      if(!strings.includes(key)){
        for(const ch of token.slice(1)){
          const name=aliases.get('-'+ch)
          if(!flags.includes(name))return empty
          used.add(name)
        }
        continue
      }
      inline=token.length>2
    }
    if(strings.includes(key)){
      if(!inline&&++i>=args.length){
        return key.startsWith('--glob.')||['--setup','--playwrightConfig','--migrations','--seed'].includes(key)?files:none
      }
    }else if(!flags.includes(key))return empty
    used.add(key)
  }
  if(test&&prefix&&!prefix.startsWith('-'))return files
  const candidates=[...flags,...strings,...(test?aliases.keys():[])]
  return show(candidates.filter(flag=>{
    const key=aliases.get(flag)??flag
    return !used.has(key)||test&&repeat.has(key)
  }))
}

const scripts=new Map([['bash',"_plasma_complete() {\n  local row current file index cword=\"$COMP_CWORD\"\n  local -a words=()\n  COMPREPLY=()\n  if type _get_comp_words_by_ref >/dev/null 2>&1; then\n    _get_comp_words_by_ref -n = -w words -i cword\n  else\n    # Plain Bash splits --config=path at '='. Readline inserts just the\n    # path, but the command still needs the complete flag and value.\n    for ((index=0; index<=COMP_CWORD; index++)); do\n      if ((index<COMP_CWORD)) && [[ \"${COMP_WORDS[index]}\" == --* && \"${COMP_WORDS[index+1]}\" == = ]]; then\n        words+=(\"${COMP_WORDS[index]}=${COMP_WORDS[index+2]-}\")\n        ((index+=2))\n      else\n        words+=(\"${COMP_WORDS[index]}\")\n      fi\n    done\n    cword=$((\"${#words[@]}\"-1))\n  fi\n  current=\"${words[cword]}\"\n  while IFS= read -r row; do\n    case \"$row\" in\n      mode:files)\n        compopt -o filenames 2>/dev/null || true\n        while IFS= read -r file; do\n          COMPREPLY+=(\"$file\")\n        done < <(compgen -f -- \"${current#--config=}\")\n        return 0 ;;\n      mode:none) return 0 ;;\n      mode:values) ;;\n      *) COMPREPLY+=(\"$row\") ;;\n    esac\n  done < <(command plasma completion -- \"$cword\" \"${words[@]}\" 2>/dev/null)\n}\ncomplete -F _plasma_complete plasma\n"],['zsh',"#compdef plasma\n_plasma_complete() {\n  local -a candidates\n  candidates=(\"${(@f)$(command plasma completion -- \"$((CURRENT-1))\" \"${words[@]}\" 2>/dev/null)}\")\n  if [[ \"$candidates[1]\" == \"mode:files\" ]]; then\n    if [[ \"${words[CURRENT]}\" == --config=* ]]; then\n      compset -P '--config='\n    fi\n    _files\n  elif [[ \"$candidates[1]\" == \"mode:values\" && $#candidates -gt 1 ]]; then\n    shift candidates\n    compadd -- \"$candidates[@]\"\n  fi\n}\ncompdef _plasma_complete plasma\n"]])
export function completion([mode,...rest]){
  if(mode==='--'&&/^\d+$/.test(rest[0])&&Number.isSafeInteger(Number(rest[0]))) {
    process.stdout.write(choices(rest.slice(1),Number(rest[0])))
  }else if(scripts.has(mode)&&rest.length===0){
    process.stdout.write(scripts.get(mode))
  }else throw Error('Expected completion bash or completion zsh')
  return 0
}
