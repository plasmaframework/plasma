import {dates} from './date-inputs.mjs'
import {SuperHeaders} from 'remix/headers'
const fields=['accept','accept-encoding','accept-language','cache-control','if-match','if-none-match','accept-charset','accept-patch','accept-post','accept-ranges','access-control-allow-headers','access-control-allow-methods','access-control-expose-headers','access-control-request-headers','allow','connection','content-encoding','content-language','link','permissions-policy','pragma','prefer','preference-applied','tracestate','via','www-authenticate','x-forwarded-for','x-robots-tag','etag','x-custom','content-type','authorization','set-cookie','cookie','vary','range']
const merge=[]
for(const name of fields){
 const h=new SuperHeaders()
 const steps=[]
 for(const value of ['one=a','two=b','one=a','','x=y',null]){
   if(value===null)h.apply({[name]:null})
   else h.apply([[name.toUpperCase(),value]])
   steps.push({value,raw:h.get(name),cookies:h.getSetCookie()})
 }
 merge.push({name,steps})
}
const edits=[]
const h=new SuperHeaders()
function save(){edits.push([...h])}
h.accept.set('text/plain',.5);save()
const old=h.accept
h.set('Accept','image/png');old.set('stale');save()
h.accept.set('TEXT/HTML',.8);save()
h.accept.clear();save()
h.acceptLanguage.set('en-AU');h.acceptEncoding.set('gzip');save()
h.cacheControl.maxAge=60;h.cacheControl.noStore=true;save()
h.contentType.mediaType='text/html';h.contentType.charset='UTF-8';save()
h.contentDisposition.type='attachment';h.contentDisposition.filename='demo file';save()
h.contentRange.unit='bytes';h.contentRange.size=12;h.contentRange.start=1;h.contentRange.end=5;save()
h.cookie.append('id','a');h.cookie.append('id','b');h.cookie.set('id','c');save()
h.ifMatch.tags.push('"one"');h.ifNoneMatch.tags.push('W/"a"');h.ifRange.value='"abc"';save()
h.set('range','bytes=2-4');h.range.ranges[0].end=7;save()
h.vary.add('Origin');h.vary.add('origin');save()
h.setCookie.push({name:'id',value:'1'},{name:'lang',value:'en'});save()
h.setCookie[0].httpOnly=true;h.setCookie.reverse();save()
h.setCookie.pop();save()
h.etag='build';h.date=1445412480123;h.contentLength=40;save()
import {SetCookie} from 'remix/headers/set-cookie'
const datesAndCookies=dates.map(input=>{
  const h=new SuperHeaders()
  h.set('date',input)
  const cookie=SetCookie.from('session=local; Expires='+input+'; Path=/; HttpOnly')
  return {input,date:h.date?.getTime()??null,expires:cookie.expires?.getTime()??null,text:String(cookie)}
})
// Inspect every property with a setter, including non-enumerable names.
// Plain wire fields deliberately bypass property conversions.
const descriptors=Object.entries(Object.getOwnPropertyDescriptors(SuperHeaders.prototype))
  .filter(([,d])=>d.set).map(([name])=>name)
const properties=[]
function exercise(name,values) {
  const h=new SuperHeaders({[name]:values[0]})
  const states=[]
  for(const [i,v] of values.entries()){
    if(i)h.apply({[name]:v})
    states.push([...h])
  }
  properties.push({name,values,states})
}
for(const prop of [...descriptors,'X-Local','xNewField','ETag','Last-Modified','ContentType'])
  exercise(prop,['one=a','two=b','one=a','',null])
for(const prop of ['date','expires','ifModifiedSince','ifUnmodifiedSince','lastModified'])
  exercise(prop,[0,-1,1445412480123,253402300800000,8640000000000000,8640000000000001,null])
for(const prop of ['age','accessControlMaxAge','contentLength','maxForwards','upgradeInsecureRequests'])
  exercise(prop,[0,42,0.125,1e22,-17,null])
for(const prop of ['acceptCharset','allow','accessControlAllowMethods','link','via','xForwardedFor','vary','setCookie'])
  exercise(prop,[['a=b','c=d'],['a=b','e=f'],['','x=y'],[],null])
exercise('etag',['raw','"quoted"','W/"weak"','*',null])
exercise('setCookie',[[{name:'id',value:'123',secure:true},{name:'mode',value:'a b',httpOnly:true}],[{name:'theme',sameSite:'lax',path:'/'}],null])

// Re-read aliases after each operation. Mutate the old reference after
// replacement and verify the raw values and native Set-Cookie lines.
const live=[]
for(const [name,seed,update] of [
  ['accept','text/plain',(f,n)=>f.set('text/x-'+n,.5)],
  ['acceptEncoding','gzip',(f,n)=>f.set('x'+n,.8)],
  ['acceptLanguage','en',(f,n)=>f.set('x-'+n,.7)],
  ['cacheControl','public',(f,n)=>f.maxAge=n],
  ['contentType','text/plain',(f,n)=>f.charset='x'+n],
  ['contentDisposition','attachment',(f,n)=>f.filename='report '+n],
  ['contentRange','bytes 2-4/99',(f,n)=>f.end=4+n],
  ['cookie','k=v',(f,n)=>f.append('key',''+n)],
  ['ifMatch','"seed"',(f,n)=>f.tags.push('"v'+n+'"')],
  ['ifNoneMatch','"seed"',(f,n)=>f.tags.push('W/"v'+n+'"')],
  ['ifRange','"seed"',(f,n)=>f.value='"v'+n+'"'],
  ['range','bytes=2-4',(f,n)=>f.ranges[0].end=4+n],
  ['vary','Origin',(f,n)=>f.add('X-'+n)],
  ['setCookie','sample=a',(f,n)=>{f[0].value='v'+n;f.push({name:'y',value:String(n),secure:true});f.reverse()}]
]){
  const key=name.replace(/[A-Z]/g,l=>'-'+l.toLowerCase())
  for(const operation of ['set','append','delete','apply','empty']){
    const fields=new SuperHeaders([[key,seed]])
    const view=fields[name],alias=fields[name],steps=[]
    const record=()=>steps.push([fields.get(key),fields.getSetCookie(),fields[name]===view])
    record()
    update(view,1);record()
    fields.set('x-other','ok')
    update(alias,2);record()
    if(operation==='set')fields.set(key.toUpperCase(),fields.get(key))
    if(operation==='append')fields.append(key.toUpperCase(),seed)
    if(operation==='delete')fields.delete(key.toUpperCase())
    if(operation==='empty')fields.apply({[name]:''})
    if(operation==='apply')fields.apply({[name]:seed})
    record()
    update(view,3);record()
    fields.set(key,seed)
    update(fields[name],4);record()
    update(alias,5);record()
    live.push({name,key,seed,operation,steps})
  }
}
export const superCases={merge,edits,datesAndCookies,properties,live}
