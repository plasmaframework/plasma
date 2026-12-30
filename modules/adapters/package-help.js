// The portable command set differs from the native Blood executable. Keep its help
// available even on hosts with no binary or application installed.
import {ansi,shouldUseColors} from './terminal.js'
import {testOption} from './test-options.mjs'

const common = [
  ['--config <path>','Read settings from this file'],
  ['-h, --help','Show command help'],
  ['--no-color','Disable terminal colours']
]

function testOptions() {
  const rows=[]
  function add(key,description,value,initial) {
    const {short,multiple,type}=testOption(key)
    const flag=(short?'-'+short+', ':'')+'--'+key
    if (type==='string') value??='path'
    if (multiple) description+=' (repeatable)'
    if (initial!==undefined) description+=' (default: '+initial+')'
    rows.push([flag+(value?' <'+value+'>':''),description])
  }
  add('browser.echo','Print browser console messages')
  add('no-browser.echo','Suppress browser console messages')
  add('browser.open','Open the browser after the run')
  add('no-browser.open','Leave the browser closed')
  for (const [group,label] of [['browser','Find browser tests'],['e2e','Find end-to-end tests'],
                              ['exclude','Skip files'],['test','Find test files']]) {
    add('glob.'+group,label,'glob',group==='test'?'**/*.test{,.e2e,.browser}.{ts,tsx}':undefined)
  }
  add('concurrency','Limit simultaneous workers','count','os.availableParallelism()')
  add('coverage','Measure coverage',undefined,'false')
  add('no-coverage','Skip coverage')
  add('coverage.dir','Write reports here','path','.coverage')
  add('coverage.include','Include sources in coverage','glob')
  add('coverage.exclude','Omit sources from coverage','glob')
  for (const metric of ['branches','functions','lines','statements']) {
    add('coverage.'+metric,'Require minimum coverage for '+metric,'percent')
  }
  add('setup','Load a setup module')
  add('playwrightConfig','Read Playwright settings')
  add('project','Select a Playwright project','name')
  add('pool','Use forks or threads','pool','forks')
  add('quiet','Hide skipped tests')
  add('no-quiet','Include skipped tests')
  add('only','Match test names by regular expression','pattern')
  add('reporter','Choose spec, files, tap or dot','name','spec')
  add('type','Select a test category','type','server, browser, e2e')
  add('watch','Run again after edits')
  add('no-watch','Run once')
  return [...rows,...common]
}

const topics={
  assets:{
    label:'assets [command]',description:'List reachable assets or inspect one path',
    usage:['assets','assets inspect <url-or-file>'],
    commands:[['inspect <url-or-file>','Check the URL, access rules and source path']],
    examples:['assets','assets inspect app/card.css']
  },
  completion:{
    description:'Generate a shell completion script',usage:['completion <bash|zsh>'],
    examples:['completion bash','completion zsh']
  },
  help:{
    label:'help [command]',description:'Explain a command and its options',
    examples:['help','help doctor','help test']
  },
  new:{
    label:'new <name>',description:'Create a Plasma project in a directory',
    usage:['new <target-dir> [--app-name <name>] [--force]'],
    examples:['new music','new music --app-name "Album library"']
  },
  db:{
    label:'db <command>',description:'Manage the configured project database',
    usage:['db wipe --force [options]','db migrate [--to <migration>] [options]',
      'db rollback [--step <count> | --to <migration>] [--dry-run] [options]',
      'db status [options]','db seed [options]','db reset --force [options]'],
    options:[
      ['--connection-env <name>','Read the database URL from a named environment variable'],
      ['--dry-run','Preview a rollback without changing the database'],
      ['--force','Confirm data loss for wipe or reset'],
      ['--journal-table <name>','Select the migration journal'],
      ['--migrations <path>','Choose the migration directory'],
      ['--seed <path>','Choose a SQL file for seed or reset'],
      ['--step <count>','Roll back this many migrations'],
      ['--to <migration>','Set the target for migrate or rollback']
    ],
    examples:['db status','db migrate','db rollback --step 1 --dry-run']
  },
  doctor:{
    description:'Report project problems and available repairs',
    usage:['doctor [--json] [--strict] [--fix] [--no-color]'],
    options:[['--json','Write structured findings'],['--strict','Fail on warnings'],
      ['--no-strict','Allow warnings'],['--fix','Apply supported repairs']],
    examples:['doctor','doctor --json --strict']
  },
  routes:{
    description:'Show registered routes in a trusted project',
    usage:['routes [--json | --table] [--no-headers] [--verbose] [--no-color]'],
    options:[['--json','Write the route manifest'],['--table','List one route per row'],
      ['--no-headers','Omit column names in table output'],['--verbose','Include full handler paths']],
    examples:['routes','routes --table --no-headers','routes --json']
  },
  test:{
    label:'test [glob]',description:'Run selected project tests',
    usage:['test [glob...] [options]'],options:testOptions,
    examples:['test','test app/**/*.test.ts','test --type server --concurrency 2','test --watch']
  },
  version:{
    description:'Print the installed Plasma version',examples:['version','--version']
  }
}

export function printHelp(name,noColor,stream=process.stdout) {
  const topic=name===undefined?{
    usage:['<command> [options]'],options:[...common,['-v, --version','Print the version']],
    commands:Object.entries(topics).map(([key,item])=>[item.label??key,item.description]),
    examples:['help routes','new music','db status','test']
  }:topics[name]
  const colour=!noColor&&shouldUseColors({stream})
  const title=text=>colour?ansi.bold+ansi.blueBright+text+ansi.reset:text
  const syntax=text=>colour?text.replace(/<[^>]+>|--?[a-zA-Z][\w.-]*/g,word=>ansi.yellowBright+word+ansi.reset):text
  const sections=[]
  function section(label,lines) {
    sections.push(title(label)+':\n  '+lines.join('\n  '))
  }
  function table(label,rows) {
    if (!rows) return
    const width=Math.max(...rows.map(([key])=>key.length))+2
    section(label,rows.map(([key,info])=>syntax(key.padEnd(width))+info))
  }
  const command=line=>syntax('plasma '+line)
  section('Usage',(topic.usage??[topic.label??name]).map(command))
  if (topic.description) sections.push(topic.description+'.')
  table('Commands',topic.commands)
  table('Options',typeof topic.options==='function'?topic.options():topic.options)
  section('Examples',topic.examples.map(command))
  stream.write(sections.join('\n\n')+'\n')
  return 0
}
