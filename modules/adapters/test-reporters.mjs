// A reporter lasts for one watch generation. Flush each file as it finishes,
// retaining only counts and the rows needed by the closing diagnostics.
export function useColour({NO_COLOR,FORCE_COLOR,CI,TERM}){
  if(NO_COLOR!==undefined)return false
  if(FORCE_COLOR!==undefined)return !['false','0'].includes(FORCE_COLOR.toLowerCase())
  return CI!=='true'&&TERM!=='dumb'&&process.stdout.isTTY===true
}

function paint(code){
  const open='\x1b['+code+'m',close=code===2?'\x1b[22m':'\x1b[39m'
  return value=>open+value.replaceAll(close,close+open).replaceAll('\x1b[0m','\x1b[0m'+open)+close
}
function palette(style){
  const red=style(31),green=style(32),dim=style(2)
  return {
    red,green,dim,cyan:style(36),
    tones:{passed:green,failed:red,todo:style(33),skipped:dim},
    dots:{passed:green('.'),failed:red('F'),skipped:dim('S'),todo:dim('T')},
  }
}
const ansi=palette(paint),plain=palette(()=>value=>value)
const marks={passed:'✓',failed:'✗',todo:'…',skipped:'↓'}
const pending=row=>row.status==='todo'||row.status==='skipped'
const title=row=>row.name?(row.suiteName??'')+' > '+row.name:row.suiteName
const note=row=>' # '+row.status+(row.reason?': '+row.reason:'')
const duration=ms=>' ('+ms.toFixed(2)+'ms)'
const total=rows=>duration(rows.reduce((sum,row)=>sum+(row.duration??0),0))
const log=value=>process.stdout.write((value??'')+'\n')

function formatFrame(line){
  // The pinned display uses relative browser mount paths in parenthesised
  // frames, followed by a separate copy of the original location suffix.
  const index=line.indexOf(' (')
  if(index<0||!line.endsWith(')'))return line
  const path=line.slice(index+2,-1).replaceAll(/https?:\/\/localhost:\d+\/|https:\/\/plasma\.test\/(?=scripts\/)/g,'/')
  const position=path.match(/:\d+:\d+$/)?.[0]??''
  const file=path.replace(/^\/scripts\/(?:@(?:pkg|test)\/)?/,'').replace(/^\s+/,'  ')
  return line.slice(0,index+2)+(path.includes('/@test/')?'./':'')+file+position+')'
}

function stackLines(stack,limit){
  // Each test and hook can have its own chain of causes. Keep secondary
  // headings and apply the frame budget to each trace individually.
  return stack.split('\n\n').flatMap((trace,index)=>
    trace.split('\n',limit+1).slice(index?0:1).map(formatFrame))
}

function diagnostic({error},indent,{red}){
  if(!error)return
  log(indent+red('Error: '+error.message))
  if(error.stack){
    const pad=indent+'  '
    log(pad+stackLines(error.stack,4).join('\n'+pad))
  }
}

function heading(name,rows,{tones,red,green}){
  const first=rows[0]
  if(pending(first)&&rows.every(row=>row.status===first.status)){
    const tone=tones[first.status]
    const reason=rows.every(row=>row.reason===first.reason)?first.reason:null
    return tone(name)+tone(note({status:first.status,reason}))
  }
  return (rows.some(row=>row.status==='failed')?red:green)(name)+total(rows)
}

function testLabel(row,name,{tones}){
  const tone=tones[row.status]
  const text=pending(row)?tone(name+note(row)):name+duration(row.duration??0)
  return tone(marks[row.status])+' '+text
}
function spec(rows,tag,failures,ink){
  const groups=Map.groupBy(rows,row=>row.suiteName||'Global')
  // A shared parent can span many sibling suites. Build its totals once.
  const parents=new Map()
  for(const [suite,children] of groups){
    for(let end=suite.indexOf(' > ');end>=0;end=suite.indexOf(' > ',end+3)){
      const key=suite.slice(0,end)
      if(!parents.has(key))parents.set(key,[...groups.get(key)??[]])
      for(const child of children)parents.get(key).push(child)
    }
  }
  let previous=[]
  for(const [suite,tests] of groups){
    const parts=suite.split(' > ')
    let depth=0
    while(depth<parts.length&&parts[depth]===previous[depth])depth++
    for(let i=depth;i<parts.length;i++){
      const group=i===parts.length-1?tests:parents.get(parts.slice(0,i+1).join(' > '))
      log('  '.repeat(i)+ink.dim('▶')+' '+heading(parts[i],group,ink)+tag)
    }
    previous=parts
    const pad='  '.repeat(parts.length)
    for(const row of tests){
      // An empty pending suite already has a heading.
      if(pending(row)&&!row.name)continue
      log(pad+testLabel(row,row.name,ink))
      if(row.status==='failed'){
        failures.push(row)
        diagnostic(row,pad+'  ',ink)
      }
    }
  }
}
function files(rows,tag,failures,ink){
  if(!rows.length)return
  const {red,green,dim}=ink
  const failed=rows.filter(row=>row.status==='failed')
  const path=rows[0].file||'(unknown)'
  log(dim('▶')+' '+(failed.length?red(path):green(path)+total(rows))+tag)
  for(const row of failed){
    log('  '+red('✗')+' '+title(row))
    diagnostic(row,'    ',ink)
    failures.push(row)
  }
  for(const row of rows)if(pending(row)&&row.reason)log('  '+testLabel(row,title(row),ink))
}

function tap(row,env,number){
  const bad=row.status==='failed'
  const directive=pending(row)?' # '+(row.status==='todo'?'TODO':'SKIP')+(row.reason?' '+row.reason:''):''
  // Keep project labels, test names and pending reasons inside one TAP row.
  const label=title(row)+(env?' # '+env:'')+directive
  log((bad?'not ok ':'ok ')+number+' - '+label.replaceAll(/[\r\n\u2028\u2029]/g,' '))
  if(bad){
    log('  ---')
    log('  message: '+(row.error?.message??'unknown error'))
    if(row.error?.stack)log('  stack: |\n    '+stackLines(row.error.stack,3).map(frame=>frame.trim()).join('\n    '))
    log('  ...')
  }
}

export function createReporter({quiet,reporter:style,colour=useColour(process.env)}){
  const ink=colour?ansi:plain
  const {red,dim,cyan,dots,tones}=ink
  const counts={passed:0,failed:0,skipped:0,todo:0}
  const fileNames=new Set(),suites=new Set()
  const failures=[],reasons=[]
  let sequence=0

  function section(project){
    if(style==='spec')log(project===undefined?'\nRunning server tests:':'\nRunning tests for project `'+project+'`:')
  }
  function projectFailure(){counts.failed++}
  function count(rows){for(const row of rows)counts[row.status]++}
  function echo(text){log(dim('[browser console]')+' '+text)}
  function file(rows,env,complete=true){
    if(complete)count(rows)
    for(const row of rows){
      if(row.file)fileNames.add(row.file)
      if(row.suiteName)suites.add(row.suiteName)
    }
    const visible=quiet?rows.filter(row=>row.status!=='skipped'):rows
    if(style==='tap'){
      if(!sequence)log('TAP version 14')
      for(const row of visible)tap(row,env,++sequence)
    }else if(style==='dot'){
      for(const row of visible){
        if(row.status==='failed')failures.push(row)
        if(pending(row)&&row.reason)reasons.push(row)
      }
      if(visible.length)process.stdout.write(visible.map(row=>dots[row.status]).join(''))
      sequence+=visible.length
    }else{
      const tag=env?' '+dim('['+env+']'):''
      if(style==='files')files(visible,tag,failures,ink)
      else spec(visible,tag,failures,ink)
    }
  }
  function finish(elapsed){
    if(style==='tap')log('1..'+sequence)
    else{
      if(style==='dot'){
        if(sequence)log()
      }else if(failures.length)log('\n'+red('Failed tests:'))
      failures.forEach((row,i)=>{
        log('\n  '+red((i+1)+')')+' '+title(row))
        if(!row.error)return
        log('     '+red(row.error.message))
        if(row.error.stack)log(stackLines(row.error.stack,3).map(frame=>'     '+frame.trim()).join('\n'))
      })
      for(const row of reasons)log('\n  '+tones[row.status](title(row)+note(row)))
      log()
    }
    const tests=counts.passed+counts.failed+counts.skipped+counts.todo
    const summary={files:fileNames.size,suites:suites.size,tests,pass:counts.passed,fail:counts.failed}
    if(counts.skipped)summary.skipped=counts.skipped
    if(counts.todo)summary.todo=counts.todo
    summary.duration_ms=elapsed.toFixed(5)
    const marker=style==='tap'?'#':cyan('ℹ')
    for(const [key,value] of Object.entries(summary))log(marker+' '+key+' '+value)
    if(style!=='tap')log()
  }
  return {section,file,count,echo,projectFailure,finish,colour,threshold:message=>console.error(red('\n'+message))}
}
