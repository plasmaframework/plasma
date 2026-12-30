import { RoutePattern } from 'remix/route-pattern'
import { createHref, CreateHrefError } from 'remix/route-pattern/href'
import { createMultiMatcher } from 'remix/route-pattern/match'
import assert from 'node:assert/strict'

const links=[]
function link(source,params={},search=[],base=null){
  const pattern=RoutePattern.parse(source)
  const resolve=p=>{
    try{return createHref(p,params,{searchParams:new URLSearchParams(search),baseURL:base??undefined})}
    catch(error){
      if(!(error instanceof CreateHrefError))throw error
      return error.details
    }
  }
  const result=resolve(pattern)
  assert.deepEqual(resolve(source),result)
  links.push({source,params,search,base,result})
}
const values=['','a','x.y','a/b','/nested//leaf/','a/../b','..','.','...','/./','%2E','?a+b#c','💡','New York','ü','100%',"~!*()'_",String.raw`a\b`,'2e','e','\n','//example.org']
for(const value of values){
  for(const source of ['/files/:value','/files/*value','/:value.txt','/*value','/prefix(/:value)','/%:value','/%2:value','/.:value'])
    link(source,{value})
}
for(const value of ['','west','blue.green','東京','BÜCHER','A_B','a b','a%b','a:b','a~b','a@b','a/b','a\\b','a?b','a#b','a\tb','a\u007fb']){
  link('https://:sub.site.test:443/x',{sub:value})
  link('http(s)://*sub.site.test:8080/x',{sub:value})
}
for(const source of ['https:///x','https://*/x','https://*:8123/a','://*/x','https://EXAMPLE.com:00443/a','https://:a.:b.:a.org/x/:c','/x/:a/:b/:a','/files/*','/optional(/*)','/foo/(:lang)/x','/foo/(:lang(/:id))/x','/foo(/:lang/:id)/x','https://a.(:lang).org/(:id)/file','/a\\:b/\\(v\\)/literal\\*star','/a\\/b','/a\\#b','//double///internal//','/archive/:id','/a/:id/(*name)/b']){
  for(const params of [{},{lang:'es',id:'one',a:'1','*':'hi/there'},{id:'A.B',name:'a/b'}])link(source,params)
}
for(const base of ['https://a.test/','https://a.test/news/old?draft','https://a.test/news/','https://a.test/news//issue/','http://a.test/news/file']){
  for(const target of ['/','/news','/news/','/news//issue/','/news//child','/news/a\\:b','/news/next?key&mode=full','https://a.test:443/news/item','https://B.test/news/items','/news/(:lang)/item?lang=fr&lang=de&debug','/news/:id','/news/*rest'])
    link(target,{id:'x/y',rest:'a.b/c'},[['mode','old'],['lang','de'],['q','a b'],['q','+']],base)
}
for(const base of ['https://site.test/path','file:///tmp/path','ftp://site.test/path','catalogue://site.test/path']){
  link(String.raw`/prefix\\:id`,{id:'..'},[],base)
  link('/prefix/:id. ',{id:'.'},[['q','value']],base)
}
const matches=[]
function group(patterns,paths,ignoreCase=false){
  const m=createMultiMatcher({ignoreCase})
  patterns.forEach((p,i)=>m.add(p,i))
  const results=paths.map(path=>{
    const url=new URL(path,'https://site.test')
    const hits=m.matchAll(url)
    assert.equal(m.match(url)?.data,hits[0]?.data)
    return [url.href,hits.map(h=>[h.data,h.params,h.paramsMeta.pathname])]
  })
  matches.push({patterns,ignoreCase,results})
}
const literals=['a','%61','a b','a%20b','a+b','a%2Bb','a/b','a%2fb','a\\/b','a.b','a%2eb','a\\.b','café','caf%C3%A9','☕','%25','a#b','100%','a\\:b','a%3Fb']
const pathsToCheck=['a','%61','a%20b','a+b','a%2bb','a%2fb','a%2Fb','a/b','a.b','a%2Eb','a%2eB','a%252Eb','%2561','%25','a%23b','a%3Fb','a:b','100%25','%E2%98%95','caf%C3%A9','caf%c3%a9','CAFÉ','%','%2','%ZZ','%FF','%E0%A0','%F0%9F%92%A1','a%00b','a%0Ab','a%5Cb','%252F','%7e','~','x..y','a.b.c','/','a//b','%2e%2e%2Fvalue']
for(const ignoreCase of [false,true]){
  group([...literals.map(x=>'/files/'+x),'/files/:id','/files/:stem.:ext','/files/*rest','/files/*name.:type','/files/*a/*b'],pathsToCheck.map(x=>'/files/'+x),ignoreCase)
  group(['/résumé/:id','/r%C3%A9sum%C3%A9/:key','/résumé/*rest','/c++/:id','/a%2Fb/:id','/a/b/:id','/foo/:id','/foo/:id?lang=en'],['/résumé/A+B','/RÉSUMÉ/Jos%C3%A9','/r%C3%A9sum%C3%A9/x%2Fy','/c%2B+/😀','/a%2fb/abc','/a/b/abc','/f%6Fo/%61?lang=en','/f%6fo/abc?lang=EN'],ignoreCase)
}
for (const patterns of [
  ['/*a/*b','/*a/:b/*c','/*head/end/*tail','/*a(/:b)','/*all'],
  ['/(:lang/)*rest','/docs(/v:major(.:minor))/*file','/docs/*a.:ext','/docs/*a(.*b)'],
  ['/x/(:p/)*a/*b','/x/*a(/:b)/end','/x/*a/end/*b','/x/*a.:b/*c']
])group(patterns,['/','/a','/a/b','/a/b/c','/a/b/c/d','/a/end/b/end/c','/docs/v2.1/a/b.json','/docs/a.b.c','/x/a/b/end','/x/end/a/end/b','/x/a.b.c/d','/x/a%2Fb.c/d','/x/a%2eb/c','/a//b'])
const work=[]
for (const [limit,path] of [[0,'/x'],[2,'/abc'],[3,'/%61b'],[4,'/a/b/c'],[2,'/💡'],[0,'/'],[0,'ftp://site.test/x'],[100,'/x']]) {
  const m=createMultiMatcher({limits:{maxMatchWork:limit}})
  m.add('/x',1)
  const url=new URL(path,'https://site.test')
  function outcome(best) {
    try{return best ? Boolean(m.match(url)) : m.matchAll(url).length>0}
    catch(e){assert.equal(e.details.limit,'maxMatchWork');return e.details}
  }
  const result=outcome(true)
  assert.deepEqual(result,outcome(false))
  work.push({limit,url:url.href,result})
}
const records=[]
for (const id of [0,42,-5,0.125,1e-6,1e-7,1e20,1e21,1e22,null,'x.y']) {
  for(const source of ['/docs(/:lang)/:id?tag=web&debug','/:id/:missing','/:id(/*rest)']) {
    const params={lang:null,id,rest:null}
    const search={tag:[null,'a b',id,'web'],page:2,empty:'',skip:null}
    let result
    try{result=createHref(source,params,{searchParams:search})}
    catch(e){assert(e instanceof CreateHrefError);result=e.details}
    records.push({source,params,search,result})
  }
}
export const urls={links,matches,work,records}
