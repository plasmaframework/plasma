// Use the same declaration and matcher in the browser and in Node. A raw
// non-ASCII character next to invalid UTF-8 exposes a host parser difference.
import {createMatcher} from 'remix/route-pattern/match'
import {createHref} from 'remix/route-pattern/href'

export function declarations(){
  const samples=['%FFé','%FF%C3%A9','💡%82','%F0%9F%92%A1%82','é%20ok','%C3%A9%20ok']
  return samples.map(q=>{
    const source='/test?q='+q
    const url=new URL(new Request('https://site.test'+source).url)
    return {source,url:url.href,href:createHref(source),hit:!!createMatcher(source).match(url)}
  })
}

// Raw declarations can reach a host's query decoder before a URL exists.
// Exercise malformed keys independently of malformed values and repeated keys.
export function mixedQueries(){
  const literals=['alpha','A+Z','é','文','💡','café','\u0125AB','e\u0301','a=b','x+y']
  const escapes=['','%','%GG','%2','%2B','%00','%FE','%ZZ%41','%41%ZZ','%C3%A9','%E0%80','%F0%9F%92%A1','%C3','%FF%20','%25','%%41']
  const rows=[]
  for(const raw of literals)for(const left of escapes)for(const right of escapes){
    const text=left+raw+right
    const source='/value?q='+text+'&'+text+'=1&q='+raw+'&q='+text
    const href=createHref(source)
    const matcher=createMatcher(source)
    rows.push([source,href,matcher.match(new URL(source,'https://site.test'))!==null])
  }
  return rows
}
