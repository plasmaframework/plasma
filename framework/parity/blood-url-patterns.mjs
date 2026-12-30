import {readFileSync} from 'node:fs'
import {RoutePattern,getRoutePatternCaptures} from 'remix/route-pattern'
import {createHref} from 'remix/route-pattern/href'
import {joinPatterns} from 'remix/route-pattern/join'

// The native list has no prototype. Give the oracle the same explicit keys.
const params=rows=>Object.fromEntries(rows.map(({name,value})=>[name,value]))
const explicit=rows=>Object.assign(Object.create(null),params(rows))
function observe(row) {
  let pattern
  try {
    pattern=RoutePattern.parse(row.pattern)
    if(row.next!==null)pattern=joinPatterns(pattern,row.next)
  }catch(e){
    if(e.name!=='ParseError')throw e
    return [{kind:e.type,source:e.source,index:e.index},e.message]
  }
  const captures=getRoutePatternCaptures(pattern).map(({part,type,name,optional})=>({part,kind:type,name,optional}))
  const out={source:pattern.source,parts:pattern.toJSON(),captures,href:null,issue:null,message:''}
  try{
    out.href=createHref(pattern,explicit(row.params),{
      searchParams:new URLSearchParams(row.search.map(({name,value})=>[name,value])),
      baseURL:row.base||undefined,
    })
  }catch(e){
    if(e.name!=='CreateHrefError')throw e
    out.message=e.message
    const d=e.details
    out.issue={kind:d.type,missing:d.missingParams??[],param_name:d.paramName??'',
      value:d.value??'',detail:d.char??d.segment??''}
  }
  return out
}
function corpus({links,records}) {
  const pairs=values=>values.filter(([,v])=>v!=null).map(([name,v])=>({name,value:String(v)}))
  return [...links,...records].map(({source,params,search,base})=>({
    pattern:source,params:pairs(Object.entries(params)),next:null,base:base??'',
    search:pairs(Array.isArray(search)?search:Object.entries(search).flatMap(([name,values])=>
      [values].flat().map(value=>[name,value]))),
  }))
}

const rows=JSON.parse(readFileSync(0,'utf8'))
console.log(JSON.stringify(rows==='corpus'?corpus((await import('./urls.mjs')).urls):rows.map(observe)))
