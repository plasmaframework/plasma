import assert from 'node:assert/strict'
import {test} from 'node:test'
import {local,requireAt} from './ui-fixture.mjs'
import {createMultiMatcher} from 'remix/route-pattern/match'
import {createMatcher} from '../src/package-pattern.js'
import {forwardedMethods,methodWork} from './router-method-work.mjs'

test('forwarded requests keep wire methods and isolate nested routing context and redirects',async()=>{
  const expected=await forwardedMethods()
  assert.deepEqual(expected.map(row=>row.response[0]),[307,307,405,404,307,307,307,307,405,307,405,307])
  assert.deepEqual(expected[1].response,[307,null,'/next',['a=1','b=2'],''])
  assert.equal(expected[5].response[4],'moved')
  assert.deepEqual(expected[4].calls[1],['before','PROPFIND','propfind','/open/a%2Fb',{},'wire'])
  assert.deepEqual(await forwardedMethods(requireAt(local)('plasma/router').createRouter),expected)
})

test('installed router separates verb work, except when HEAD needs a ranked candidate list',async()=>{
  const expected=await methodWork()
  const actual=await methodWork(requireAt(local)('plasma/router').createRouter)
  assert.deepEqual(actual,expected)
  const results=expected.flatMap(({cases})=>cases.map(([, ,outcome])=>outcome))
  assert.equal(results.length,240)
  assert.equal(results.filter(row=>row[0]===200).length,172)
  assert.equal(results.filter(row=>row[0]===405).length,30)
  assert.equal(results.filter(row=>row.limit==='maxMatchWork').length,38)
})

const groups=[
  ['/*one'],['/:slug'],['/items/:id'],['/items/*rest'],
  ['/items/:id','/items/:name','/items/*rest','/*more'],
  ['/items/fixed','/items/:id','/*rest'],
  ['/:first/:next','/:first/fixed','/items/:label','/items/*rest','/*rest'],
  ['/items/:id/tag/*tail','/items/:id/*tail','/items/*tail'],
  ['/items/fixed','/items/fixed','/other'],
  ['/items/:slug?tab','/items/:id?tab=open','/items/*rest'],
  ['/items/fixed?tab=open','/items/:id?tab=open','/items/*rest'],
  ['/items/:id','/items/:key?tab=open','/*tail'],
  ['/items/fixed?tab','/items/fixed?tab=open','/items/fixed'],
  ['/items/fixed?tab=open','/other?tab'],
]
const targets=['/','/items','/items/fixed','/items/new/','/items/a%2Fb','/items/a.b',
  '/items//','/x/y','/items/x/tag/one/two','/other/path','/items/%FF','/items/fixed?tab=open','/items/fixed?tab','/items/fixed?foo&tab=closed','/items/id?tab=open&tab=closed']
  .map(path=>new URL(path,'https://scope.invalid/'))

function evaluate(matcher,method,url){
  try{
    const result=matcher[method](url)
    return (method==='matchAll'?result:result?[result]:[]).map(hit=>[hit.data,hit.params,hit.paramsMeta.pathname])
  }catch(error){
    if(error.name!=='MatcherResourceError')throw error
    return error.details
  }
}

test('plain segments, query constraints and wildcards charge shared visits and leaf candidates',()=>{
  let rows=0
  for(const paths of groups){
    for(let maxMatchWork=0;maxMatchWork<=36;maxMatchWork++){
      const [reference,local]=[createMultiMatcher,createMatcher].map(create=>{
        const matcher=create({limits:{maxMatchWork}})
        paths.forEach((pattern,index)=>matcher.add(pattern,index))
        return matcher
      })
      for(const url of targets)for(const method of ['match','matchAll']){
        const expected=evaluate(reference,method,url),actual=evaluate(local,method,url)
        assert.deepEqual(actual,expected,[paths,method,url.href,maxMatchWork].join(' '))
        rows++
      }
    }
  }
  assert.equal(rows,15540)
})
