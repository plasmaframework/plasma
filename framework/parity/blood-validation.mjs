// The two pages each get their own schema constructors, metadata symbols
// and form implementation. Only the scenarios cross the boundary.
import {schemaFor, forms, detached} from './ui-form.mjs'

const pinned = location.hostname === 'reference.invalid'
const [s,check,convert,meta,lazy,raw,form,ui,c,jsx] = pinned ? await Promise.all([
  import('remix/data-schema'), import('remix/data-schema/checks'), import('remix/data-schema/coerce'),
  import('remix/data-schema/experimental'), import('remix/data-schema/lazy'), import('remix/data-schema/form-data'),
  import('remix/data-schema/experimental/form'), import('@remix-run/ui/form'),
  import('remix/component'), import('remix/component/jsx-runtime')
]) : await Promise.all([
  import('/modules/data-schema.js'),import('/modules/data-schema-checks.js'),import('/modules/data-schema-coerce.js'),
  import('/modules/data-schema-experimental.js'),import('/modules/data-schema-lazy.js'),
  import('/modules/data-schema-form-data.js'),import('/modules/data-schema-experimental-form.js'),
  import('/modules/ui-form.js'),import('/modules/component.js'),import('/modules/jsx-runtime.js')
])

function describe(value) {
  if(value===undefined) return {kind:'undefined'}
  if(typeof value==='number' && (!Number.isFinite(value)||Object.is(value,-0)))return {number:Object.is(value,-0)?'-0':String(value)}
  if(typeof value==='bigint'||typeof value==='symbol')return {type:typeof value,value:String(value)}
  if(value instanceof Set)return {set:[...value].map(describe)}
  if(value instanceof Map)return {map:[...value].map(describe)}
  if(value instanceof Date)return {date:String(value.getTime())}
  if(value instanceof File)return {file:value.name,size:value.size,type:value.type}
  if(Array.isArray(value))return value.map(describe)
  if(value && typeof value==='object'){
    return Object.fromEntries(Reflect.ownKeys(value).map(k=>[String(k),describe(value[k])]))
  }
  return value
}
function call(fn){
  try { return describe(fn()) }
  catch(error){return {error:error.name,message:error.message,issues:error.issues,validation:error instanceof s.ValidationError}}
}
const errorMap=({locale,path,code})=>[locale,path.map(String).join('.'),code].join('/')
export function addresses(samples){
  const rules={email:s.string().pipe(check.email()),url:s.string().pipe(check.url())}
  return samples.map(([type,text])=>s.parseSafe(rules[type],text))
}

export function core(){
  const key=Symbol('key')
  const rows=[...[s,check,convert,meta,lazy,raw,form,ui].map(api=>Object.keys(api).filter(k=>k!=='bind').sort())]
  const sample=[null,undefined,false,true,'','   ',' a ','é','☀️','☔🌧','e\u0301',0,-0,.5,10,-42,42n,NaN,Infinity,
    key,Symbol('key'),[],{},new Date(0),new Date(NaN),new Map(),new Set()]
  const trials=(rule,values,options={})=>{
    for(const input of values)rows.push([call(()=>s.parseSafe(rule,input,options)),call(()=>s.parse(rule,input,options))])
  }
  for(const rule of [s.any(),s.number(),s.null_(),s.string(),s.boolean(),s.bigint(),s.symbol(),s.undefined_(),
      s.instanceof_(Date),s.literal(key),s.literal(NaN),s.enum_(['',false,42n,key]),s.nullable(s.optional(s.string())),
      s.defaulted(s.number(),42),s.string().pipe(check.minLength(2),check.maxLength(4)),
      s.number().pipe(check.min(-1),check.max(4)),s.union([s.number(),s.string()])])trials(rule,sample)
  for(const rule of Object.values(convert)) {
    trials(rule(),sample.concat(['0',' FALSE ','True','t','YES','1e3','0.45','0o11','0xFF','+2','0b01','-2n','-0',
      '1_000','2000-02-29','2026-04-01T01:02:03.123+11:00','not-a-date','1e999']),
      {locale:'en-AU',errorMap})
  }
  trials(convert.bigint(),['1'.repeat(4096),'1'.repeat(4097),' '.repeat(4096)+'2'])
  for(const count of [0,1,2,3,4,5,255,256,257]){
    for(const text of ['x','雨','☔🌧','e\u0301','\ud834']){
      trials(s.string().pipe(check.minLength(count),check.maxLength(count)),[text.repeat(count)])
    }
  }
  for(const limit of [-Infinity,-2,0,4,Infinity,NaN]){
    trials(s.number().pipe(check.min(limit)),[-2,-1,0,1,4,5])
    trials(s.number().pipe(check.max(limit)),[-2,-1,0,1,4,5])
  }
  const shape={name:s.string(),rating:s.optional(s.number())}
  const inherited=Object.create({name:'Ana'})
  for(const abortEarly of [false,true]){
    const options={abortEarly,locale:'fr',errorMap}
    for(const unknownKeys of ['strip','passthrough','error']){
      trials(s.object(shape,{unknownKeys}),[{},inherited,{name:'Ed',rating:0,x:4},
        {name:0,rating:'n/a',foo:'bar'},{name:'',rating:undefined},null,[]],options)
    }
    trials(s.tuple([s.number(),s.string()]),[null,[],[3],[3,'book'],[true,4],new Array(2),[3,'a','b']],options)
    trials(s.array(s.string().transform(x=>x.toUpperCase())),[['á','b'],[0,1],new Array(2),{}],options)
    trials(s.set(s.string().transform(x=>x.length)),[new Set(['a','b','cc']),new Set(['x',2,false]),[]],options)
    trials(s.record(s.string().transform(x=>x.toUpperCase()),s.number()),[{a:1,b:0},{x:'',y:false},[]],options)
    trials(s.map(s.number(),s.boolean()),[new Map([[1,true],[2,false]]),new Map([['x',0],[1,2]]),{}],options)
    trials(s.variant('k',{n:s.object({k:s.literal('n'),x:s.number()}),s:s.object({k:s.literal('s'),x:s.string()})}),
      [{},{k:'n',x:2},{k:'s',x:2},{k:'other'},null],options)
  }
  let builds=0
  const item=lazy.lazy(()=>{builds++;return s.object({name:s.string(),children:s.array(item)})})
  trials(item,[{name:'A',children:[{name:'B',children:[]}]},{name:1,children:[{},null]},null])
  rows.push(builds)
  let calls=0
  const delayed=lazy.lazy(()=>{if(!calls++)throw Error('not ready');return s.string()})
  trials(delayed,['first','second',3])
  rows.push(calls)
  const paths=[]
  const custom=s.createSchema((x,context)=>{
    paths.push(context.path)
    return x ? {value:x} : s.fail('Required',context.path)
  })
  trials(s.array(s.object({x:custom})),[[{x:'ok'},{x:0},{}]])
  rows.push(paths,s.createIssue('none',[]),s.createIssue('one',['n',0]),s.fail('failed',['n'],{
    code:'missing',parseOptions:{libraryOptions:{locale:'en',errorMap}}}))
  const foreign={'~standard':{version:1,vendor:'fixture',validate:value=>value===1?{value:2}:{issues:[{message:'one'}]}}}
  trials(foreign,[0,1])
  let defaults=0
  const value=s.string().pipe(check.minLength(1),check.maxLength(5))
  const wrapped=s.defaulted(value,()=>{defaults++;return 'a'}).transform(v=>v.length).pipe(check.min(2)).refine(n=>n!==4).transform(n=>n+1)
  const nested={value:wrapped}
  const rule=s.object(nested).refine(()=>true)
  rows.push(meta.getSchemaMetadata(rule).shape===nested)
  for(const field of [s.any(),s.undefined_(),s.nullable(s.optional(value)),value,wrapped,s.boolean(),{}]){
    rows.push(meta.getSchemaMetadata(field))
  }
  rows.push(defaults)
  trials(rule,[{}, {value:'abc'},{value:4},{value:'four'}])
  rows.push(defaults)
  return rows
}

export function submission(){
  const rows=[]
  const required={errorMap}
  const coded=form.object({
    title:form.text(s.string().pipe(check.minLength(3)),{name:'doc',...required}),
    notes:form.text(s.optional(s.string()),{empty:'preserve'}),
    price:form.number(s.number().pipe(check.min(1)),required),
    accept:form.checkbox(s.literal(true),required),
    pass:form.password(s.string()),secret:form.text(s.string(),{sensitive:true}),
    tags:form.fields(s.array(s.string())),upload:form.file(s.optional(s.any())),pictures:form.files(s.array(s.any()))
  })
  const plain=raw.object({
    name:raw.field(s.string(),{name:'doc'}),tags:raw.fields(s.array(s.string())),
    avatar:raw.file(s.optional(s.any()),{name:'upload'}),images:raw.files(s.array(s.any()),{name:'pictures'})
  })
  for(const field of Object.values(coded.entries)){
    rows.push([form.isFormField(field),Object.isFrozen(field)])
    if(form.isFormField(field))for(const input of [undefined,null,false,true,'','  ','10','x',0,2]){
      rows.push(call(()=>form.validateField(field,input,['field'],{locale:'en-AU'})))
    }
  }
  for(const abortEarly of [true,false])for(const data of [new FormData(),new URLSearchParams()]){
    const record=()=>{
      for(const [api,rule] of [[form,coded],[s,plain]]){
        rows.push([call(()=>api.parseSafe(rule,data,{abortEarly})),call(()=>api.parse(rule,data,{abortEarly}))])
      }
    }
    record()
    for(const [key,value] of [['doc','Hello'],['notes',''],['pass','typed secret'],['secret','private'],
             ['tags','one'],['tags','two'],['price','1e2'],['accept','false']]){
      data.append(key,value)
      record()
    }
    data.set('price','not numeric');record()
    data.set('price','0');record()
    data.set('price','4')
    if(data instanceof FormData){
      const photo = new File(['abc'],'tree.txt',{type:'text/plain',lastModified:1})
      data.append('pictures',new File([],''));record()
      data.append('upload',photo);data.append('pictures',photo);record()
      data.append('pictures','text');data.append('tags',photo);record()
      data.set('doc',photo);data.set('upload','text');record()
    }
  }
  return rows
}

export function constraints(){
  const samples=[s.string().pipe(check.minLength(2),check.maxLength(11)),s.number().pipe(check.min(-2),check.max(9)),
    s.optional(s.string().pipe(check.minLength(4))),s.string().pipe(check.minLength(2)).transform(x=>x.length).pipe(check.min(3)),
    s.boolean(),s.literal(true),s.array(s.string()),s.array(s.string()).refine(a=>a.length>0)]
  const types='text email url search tel date month week time datetime-local color hidden radio button submit reset image number range select textarea file checkbox password'.split(' ')
  const rows=samples.flatMap(sample=>types.flatMap(type=>[true,false].map(multiple=>ui.getConstraints(sample,{type,multiple}))))
  rows.push(call(()=>ui.getConstraints({'~run'(){throw Error('invalid')}},{type:'text'})))
  return rows
}
export const feedback=()=>forms(c,jsx.jsx,ui,schemaFor(s,check,form)).interact()
export const unbound=()=>detached(c,jsx.jsx,ui)
export function privateAlias(){
  const schema=form.object({password:form.password(s.string(),{name:'value'}),echo:form.text(s.string(),{name:'value'}),
    title:form.text(s.string())})
  const data=new FormData()
  data.append('value','private')
  return form.parseSafe(schema,data).values
}

export async function markup(){
  const {renderToString}=pinned?await import('remix/component/server'):await import('/modules/component-server.js')
  const scenarios=forms(c,jsx.jsx,ui,schemaFor(s,check,form)).ssr()
  const results=[]
  for(const node of scenarios) {
    const errors=[]
    const saved=console.error
    try {
      console.error=error=>errors.push(String(error))
      results.push({html:await renderToString(node),errors})
    } catch(error){
      results.push({thrown:String(error),errors})
    } finally {console.error=saved}
  }
  return results
}

export async function protocols(){
  const text=s.string(), path=['item',1], issues=[{message:'missing',path}]
  const converted={ok:true}, options={libraryOptions:{locale:'en-AU'}}
  let forwarded=true
  const validator={'~standard':{version:1,vendor:'fixture',validate(input,settings){
    forwarded &&= settings===options
    return input?{value:converted}:{issues}
  }}}
  const rows=[text['~standard'].version,text['~standard'].vendor,text.pipe()===text,
    s.createIssue('missing',path).path===path,s.parse(validator,true,options)===converted,
    s.parseSafe(validator,false,options).issues===issues,new s.ValidationError(issues,'custom').message]
  try {s.parse(validator,false,options)}
  catch(error){rows.push(error instanceof s.ValidationError,error.message,error.issues===issues)}
  rows.push(forwarded)
  const output=Promise.resolve(3)
  rows.push(s.parse(text.transform(()=>output),'x')===output)
  const source=new FormData()
  source.append('tags','red');source.append('tags','blue')
  const spec=raw.object({
    upper:raw.fields(s.array(s.string()).transform(values=>values.reverse()),{name:'tags'}),
    copy:raw.fields(s.array(s.string()),{name:'tags'})
  })
  rows.push(s.parse(spec,source),s.parse(spec,source),source.getAll('tags'))
  return rows
}

export async function syncOnly(options){
  const outcomes=[]
  const validate=async()=>({value:1})
  for(const schema of [{'~standard':{validate}},s.createSchema(validate)]){
    for(const parse of [s.parse,s.parseSafe]){
      try {const result=parse(schema,true,options); outcomes.push(result===undefined?'absent':String(result.success))}
      catch(error){outcomes.push(error.name)}
    }
  }
  return outcomes
}

export function standalone(){
  const host=document.createElement('form')
  host.innerHTML='<input id="contact-field-name" name="name" data-kind="text" data-form-input data-field="name" data-error="contact-error-name"><p id="contact-error-name"></p>'
  const signals=[],rows=[]
  const stop=ui.onInputValidation(host,(event,signal)=>{
    rows.push([event.field,event.touched,...event.errors])
    signals.push(signal)
  })
  const binding=ui.bind(host,{name:{validate:value=>value==='ok'?undefined:'required'}})
  const input=host.firstChild
  input.dispatchEvent(new Event('focusout'))
  const field=binding.fields.name
  binding.replaceSubmission({values:{name:'ok'},errors:{fields:{name:['reserved']}}})
  rows.push([field===binding.fields.name,input.value,host.lastChild.textContent])
  stop()
  binding.destroy()
  input.dispatchEvent(new Event('change'))
  rows.push(signals.every(signal=>signal.aborted))
  return rows
}

export async function guide(){
  const {profile}=await import('/profile.mjs')
  const root=c.createRoot(document.querySelector('main'))
  root.render(profile)
  root.flush()
  const name=document.querySelector('input[name="name"]')
  const signals=[]
  const stop=ui.onInputValidation(name,event=>signals.push([event.field,event.touched,event.errors.length]))
  const snapshot=()=>[name.value,name.validity.valid,document.querySelector('p').textContent.length>0]
  const rows=[name.required,name.minLength,document.querySelector('label').control===name]
  name.dispatchEvent(new Event('focusout',{bubbles:true}))
  root.flush()
  rows.push(snapshot())
  name.value='Ada'
  name.dispatchEvent(new Event('input',{bubbles:true}))
  root.flush()
  rows.push(snapshot(),signals)
  stop()
  root.dispose()
  return rows
}

export async function compatibility(){
  const options = pinned ? undefined : {compatibility:'remix-3.5.0'}
  const result = await syncOnly(options)
  for (const validate of [
    async () => ({issues:[{message:'later'}]}), () => ({issues:[{message:'today'}]}),
    () => ({value:null}), () => { throw new RangeError('callback') }
  ]) {
    for (const schema of [{'~standard':{validate}},s.createSchema(validate)]) {
      for (const read of [s.parse,s.parseSafe]) {
        try { result.push(describe(read(schema,42,options))) }
        catch (error) { result.push([error.name,error.message]) }
      }
    }
  }
  // A public quiz answer has a masked edit control and a second field
  // for a published answer. Never use credentials in this fixture.
  for (const reverse of [false,true]) for (const Data of [FormData,URLSearchParams]) {
    const entries = [
      ['masked',form.password(s.string(),{name:'answer'})],
      ['publicAnswer',form.text(s.string(),{name:'answer'})],
      ['title',form.text(s.string())],
    ]
    const publicAliases = ['publicAnswer']
    const schema = form.object(Object.fromEntries(reverse?entries.reverse():entries),
      pinned?undefined:{...options,publicAliases})
    publicAliases.length = 0
    const data = new Data()
    data.append('answer','Canberra')
    result.push(form.parseSafe(schema,data).values)
  }
  return result
}

export async function refusals(){
  const options = {compatibility:'remix-3.5.0'}
  const entries = {masked:form.password(s.string()),note:form.text(s.string(),{sensitive:true}),
    alias:form.text(s.string(),{name:'masked'}),title:form.text(s.string())}
  const result = []
  for(const aliases of [['masked'],['note'],['missing'],'alias',[false],['toString']]){
    try {form.object(entries,{...options,publicAliases:aliases}); result.push(false)}
    catch(error){result.push(error.name)}
  }
  const input = new FormData()
  input.append('masked','public')
  for(const settings of [options,{publicAliases:['alias']},Object.create({...options,publicAliases:['alias']})]){
    result.push(form.parseSafe(form.object(entries,settings),input).values)
  }
  for(const settings of [Object.create(options),{},options]){
    const schema = s.createSchema(async()=>{throw new Error('later')})
    try {result.push(s.parseSafe(schema,42,settings).success)}
    catch(error){result.push(error.name)}
  }
  await new Promise(resolve=>setTimeout(resolve,0))
  return result
}
