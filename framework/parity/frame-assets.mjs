// Compare resources installed during frame replacement, including CSP source selection.
export async function compare({component:{run}}){
  const tag=(data,managed=true)=>'<script type="importmap" nonce="server" '+(managed?'data-rmx-import-map':'')+'>'+JSON.stringify(data)+'</script>'
  document.head.insertAdjacentHTML('beforeend','<meta name=rmx-nonce nonce="page">'+tag({imports:{first:'/a.js'}},false))
  document.body.innerHTML='<!-- rmx:f:f11111111 --><p>Start</p><!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f11111111":{"src":"/list","name":"list","status":"resolved"}}}</script>'
  const scan=()=>[...document.head.querySelectorAll('script[data-rmx-import-map]')].map(n=>[n.nonce,JSON.parse(n.textContent)])
  const rows=[],preloads=[]
  let content,headers
  const app=run({loadModule(){throw Error('unexpected')},
    resolveFrame(){return new Response(content,{headers:{'content-type':'text/html',...headers}})},
    processClientEntryPreloads(hrefs){preloads.push([hrefs,scan().length]);return []}
  })
  await app.ready()
  const frame=app.frames.get('list')
  async function replace(markup,policy,report){
    headers={}
    if(policy!==undefined)headers['Content-Security-Policy']=policy
    if(report!==undefined)headers['Content-Security-Policy-Report-Only']=report
    content=markup+'<p>View</p>'
    const result=await frame.reload()
    rows.push([result.aborted,document.body.innerText,scan(),document.body.querySelectorAll('script[data-rmx-import-map],meta[name=rmx-nonce]').length,
      [...document.body.querySelectorAll('style')].map(n=>n.nonce),preloads.splice(0)])
  }
  await replace(tag({imports:{first:'./a.js',second:'/b.js'}})+'<link rel="modulepreload" data-rmx-module-preload href="/b.js">')
  await replace(tag({imports:{first:'https://app.invalid/a.js',second:'./b.js'}}))
  await replace(tag({imports:{skip:3,also:'./c.js'}})+tag({scopes:{'/nested/':{first:'/d.js'}}}))
  await replace(tag({integrity:{'/a.js':'sha256-YWJj'}})+tag({integrity:{'./a.js':'sha256-YWJj','/d.js':'sha256-ZGVm'}}))
  await replace(tag({imports:{same:'/same.js'}})+tag({imports:{same:'/same.js',more:'/more.js'}}))
  const script=document.createElement('script')
  script.type='importmap'
  script.textContent='{"imports":{"outside":"/external.js"}}'
  document.head.append(script)
  await replace(tag({imports:{outside:'./external.js',other:'/ok.js'}}))
  for(const [header,report] of [
    [],["script-src 'nonce-server'"],[undefined,"default-src 'nonce-server'"],
    ["style-src 'nonce-server';script-src 'nonce-other'"],
    ["script-src 'nonce-other';script-src-elem 'nonce-server'"],
    ["SCRIPT-SRC 'nonce-server'; script-src 'nonce-other'"],
    ["script-src;script-src 'nonce-server'"],
    ["img-src 'nonce-server'"],["default-src 'nonce-server',style-src 'nonce-server'"],
    ["default-src 'nonce-server',style-src 'nonce-other'"],
    ["default-src 'self'","default-src 'nonce-server'"],
    ["style-src 'nonce-server' 'nonce-server'"],["style-src-elem 'nonce-server'"]]){
    await replace('<meta name="rmx-nonce" nonce="untrusted"><style nonce="server">p{color:blue}</style><style nonce="keep">p{margin:0}</style>',header,report)
  }
  app.dispose()
  return rows
}
