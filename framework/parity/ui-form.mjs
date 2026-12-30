// The oracle supplies schema values only. The installed packages have no
// access to the oracle's code, including in the standalone browser exercise.
export function schemaFor(d,checks,fd) {
  const message=({code,path})=>path.join('.')+' '+code
  return fd.object({
    'full name':fd.text(d.string().pipe(checks.minLength(3),checks.maxLength(9)),{
      name:'person',errorMap:message
    }),
    note:fd.text(d.string(),{empty:'preserve'}),
    secret:fd.password(d.string()),
    pin:fd.text(d.string(),{sensitive:true}),
    amount:fd.number(d.number().pipe(checks.min(2),checks.max(12)),{errorMap:message}),
    consent:fd.checkbox(d.literal(true),{errorMap:message}),
    city:fd.text(d.string(),{errorMap:message}),
    tags:fd.fields(d.array(d.string()).refine(items=>items.length>0,'Choose a tag')),
    days:fd.fields(d.array(d.string()).refine(items=>items.length>0,'Choose days')),
    photo:fd.file(d.optional(d.any())),
    images:fd.files(d.array(d.any()).refine(files=>files.length>0,'Upload images'))
  })
}

export function forms(component,jsx,ui,schema) {
  const h=component.createElement
  const {Context,root,control,label,error,onInputValidation}=ui
  const trace=[],signals=[]
  let current,initial,group=['A B','α','disabled'],show=true
  const first={
    values:{'full name':'Ed',note:'hello',amount:'4',consent:true,secret:'hidden',pin:'sensitive',
      city:'Melbourne',tags:['A B','disabled'],days:['Mo','Tu']},
    errors:{fields:{'full name':['First','Second']},form:['Not saved']}
  }
  const next={
    values:{'full name':'Alice',note:'',amount:'1',consent:false,city:'Sydney',days:['Tu'],tags:['α']},
    errors:{fields:{amount:['Too low']},form:[]}
  }
  const context=(children,props={},key)=>jsx(Context,{id:'scope',schema,children,...props},key)
  function report(event,signal){
    trace.push(['validation',event.field,event.errorId,event.touched,event.errors,event.target.id,
      event.currentTarget.localName,event.eventPhase,event instanceof ui.InputValidationEvent,
      signals.at(-1)?.aborted])
    signals.push(signal)
  }
  function view(submission,props={},key='default') {
    return h('article',{},context(({fields,errors})=>{
      current=fields
      initial??=fields
      const person=fields['full name']
      const input=(name,props={})=>h('input',{mix:control(fields[name]),...props})
      return h('form',{mix:[root(),onInputValidation(report,true)]},
        h('label',{mix:label(person)},'Name'),
        input('full name',{'aria-describedby':'help scope-error-full%20name  help2 '}),
        h('p',{mix:error(person)},person.errors.join('|')),
        h('small',{},errors.form?.join(', ')),
        h('textarea',{mix:control(fields.note)}),
        input('secret'),input('pin'),input('amount',{max:8}),input('consent',{'aria-invalid':'false'}),
        ['Sydney','Melbourne'].map(value=>input('city',{key:value,type:'radio',value})),
        h('label',{mix:label(fields.tags,'A B')},'Tag A'),
        group.map(value=>input('tags',{key:value,value,disabled:value==='disabled'})),
        h('select',{mix:control(fields.days)},['Mo','Tu','We'].map(day=>h('option',{value:day},day))),
        input('photo'),input('images'),
        h('input',{id:'plain',required:true,'aria-invalid':'true','aria-describedby':'info plain-err',
          'data-form-error-id':'plain-err'}),
        h('span',{id:'plain-err'},'Check again'),
        show?input('note',{key:'extra',id:'extra',name:'alt',type:'hidden'}):null)
    },{submission,...props},key))
  }
  function ssr(){
    const controlCase=(key,props,tag='input')=>context(({fields})=>h(tag,{...props,mix:control(fields[key])}))
    return [
      view(first),view(),
      context(({fields})=>h('label',{htmlFor:'custom',mix:label(fields.city,0)})),
      context(({fields})=>h('i',{id:'custom',mix:error(fields.note)})),
      controlCase('full name',{required:false,id:'override',type:'email',name:'email',minLength:5}),
      controlCase('amount',{type:'range'}),controlCase('city',{},'select'),
      ...['submit','reset','image','button','hidden','url','month','color'].map(type=>controlCase('note',{type})),
      h('form',{mix:root()}),h('input',{mix:control({})}),h('label',{mix:label({})}),h('p',{mix:error({})}),
      context(()=>h('input',{mix:control({})})),
      context(({fields})=>context(()=>h('label',{mix:label(fields.note)}))),
      context(()=>'bad',{schema:{}}),
      ...['field','text','password','number','checkbox'].map(kind=>
        context(({fields})=>h('input',{mix:control(fields.bad)}),
          {schema:{entries:{bad:{kind,schema:schema.entries.note.schema}}}})),
      controlCase('tags',{multiple:false},'select'),controlCase('note',{multiple:true},'select'),
      controlCase('amount',{type:'text'}),controlCase('secret',{type:'text'}),
      controlCase('amount',{},'textarea'),controlCase('consent',{},'select'),controlCase('pin',{},'div')
    ]
  }
  async function interact(){
    const container=document.body.appendChild(document.createElement('main'))
    const app=component.createRoot(container)
    const one=selector=>container.querySelector(selector)
    const fire=(n,type,bubbles=true)=>n.dispatchEvent(new Event(type,{bubbles,cancelable:true}))
    const state=stage=>{
      app.flush()
      trace.push([stage,Object.isFrozen(current),current===initial,
        Object.keys(current).map(key=>{
          const f=current[key]
          return [f.kind,f.name,f.id,f.errorId,f.errors,f.touched,Object.isFrozen(f)]
        }),[...container.querySelectorAll('input,select,textarea')].map(n=>[
          n.id,n.name,n.type,n.value,n.checked,n.defaultChecked,n.defaultValue,n.required,
          n.minLength,n.maxLength,n.min,n.max,n.step,n.multiple,n.validity.valid,n.validationMessage,
          n.hasAttribute('data-touched'),n.getAttribute('data-form-error-id'),
          n.getAttribute('aria-describedby'),n.getAttribute('aria-invalid'),
          n.options&&[...n.options].map(o=>[o.selected,o.defaultSelected])
        ]),one('label').htmlFor,one('p').textContent,one('small').textContent,one('#plain-err').hidden])
    }
    app.render(view(first))
    state('initial')
    const form=one('form'),person=one('[name=person]'),field=current['full name']
    const plain=one('#plain')
    fire(plain,'input')
    state('cleared plain')
    fire(plain,'invalid',false)
    plain.value='ok'
    fire(plain,'input')
    person.value='x'
    fire(person,'input',false)
    state('revealed')
    field.setCustomErrors(['','in use','blocked'])
    state('supplemental')
    person.value='Alice'
    fire(person,'change')
    state('edited')
    const amount=one('[name=amount]')
    amount.value='1'
    fire(amount,'focusout')
    state('numeric')
    const consent=one('[name=consent]')
    consent.checked=false
    fire(consent,'invalid',false)
    const city=one('[value=Melbourne]')
    city.checked=false
    fire(city,'focusout')
    const tag=one('[name=tags]')
    tag.checked=false
    fire(tag,'focusout')
    state('groups')
    current.tags.setCustomErrors(['tag reserved'])
    state('group custom')
    group=['α','disabled']
    show=false
    app.render(view(first))
    await Promise.resolve()
    state('removed')
    fire(tag,'input')
    current.tags.setCustomErrors([])
    const drop=new DataTransfer()
    drop.items.add(new File(['hello'],'photo.txt',{lastModified:1234}))
    one('[name=images]').files=drop.files
    fire(one('[name=images]'),'change')
    one('[name=secret]').value='not restored'
    one('[name=pin]').value='not restored'
    app.render(view(next))
    state('replacement')
    amount.value='7'
    fire(amount,'input')
    current.amount.setCustomErrors(['reserved'])
    form.addEventListener('reset',event=>event.preventDefault(),{once:true})
    form.reset()
    await Promise.resolve()
    state('cancel reset')
    form.reset()
    await Promise.resolve()
    state('reset')
    app.render(view(undefined))
    state('clear submission')
    app.render(view(first,{schema:{...schema}},'other'))
    state('keyed replacement')
    app.dispose()
    const before=trace.length
    field.setCustomErrors(['detached'])
    fire(person,'input')
    form.reset()
    await Promise.resolve()
    trace.push(['disposed',signals.length,signals.every(s=>s.aborted),before===trace.length,container.childElementCount])
    return trace
  }
  return {ssr,interact}
}
// A plain application schema also exercises the component workflow without
// loading any validation library on the page.
export async function detached(component,jsx,ui){
  const h=component.createElement
  const box=document.createElement('section')
  const app=component.createRoot(box)
  let fields,fail=false,attached=true
  const trace=[]
  const text={
    '~run'(value,{path}){
      if(fail&&path.length)throw Error('validation failed')
      return value==='bad'?{issues:[{message:'Unavailable'}]}:{value}
    }
  }
  const schema={entries:{
    name:{kind:'field',formKind:'text',schema:text},
    reason:{kind:'field',formKind:'text',schema:text},
    choice:{kind:'field',formKind:'checkbox',schema:text},
    days:{kind:'fields',schema:{'~run':value=>value.includes('A')?{value}:{issues:[{message:'Need A'}]}}}
  }}
  const mark=(event,signal)=>trace.push([event.field,event.touched,event.errors,signal.aborted])
  const render=submission=>app.render(jsx(ui.Context,{id:'test',schema,submission,children:state=>{
    fields=state.fields
    return h('section',{mix:ui.onInputValidation(mark)},
      h('input',{id:'fixed',value:'fixed',mix:ui.control(fields.name)}),
      h('input',{id:'reason',defaultValue:'bad',mix:attached?ui.control(fields.reason):undefined}),
      h('input',{id:'choice',checked:true,mix:ui.control(fields.choice)}),
      ...['A','B'].map(value=>h('input',{id:value,value,mix:ui.control(fields.days)})))
  }}))
  const find=id=>box.querySelector('#'+id)
  const edit=(node,type)=>{node.dispatchEvent(new Event(type));app.flush()}
  render()
  const n=find('reason')
  edit(n,'focusout')
  trace.push(['before',n.validationMessage,n.getAttribute('aria-describedby')])
  fail=true
  try{fields.reason.setCustomErrors(['check'])}
  catch(e){trace.push(['throw',e.message,n.validationMessage])}
  finally{fail=false}
  n.value='ok'
  edit(n,'input')
  fields.reason.setCustomErrors([])
  const a=find('A'),b=find('B')
  edit(b,'focusout')
  trace.push(['empty',a.validationMessage,b.validationMessage])
  a.checked=true
  edit(a,'change')
  trace.push(['selected',a.validationMessage,b.validationMessage])
  render({values:{name:'other',reason:'saved',choice:false,days:['B']},errors:{fields:{}}})
  trace.push(['control',find('fixed').value,n.value,find('choice').checked,a.checked,b.checked])
  attached=false
  render()
  await Promise.resolve()
  const start=trace.length
  fields.reason.setCustomErrors(['stale'])
  edit(n,'input')
  trace.push(['unbound',n===find('reason'),trace.length===start])
  app.dispose()
  return trace
}
