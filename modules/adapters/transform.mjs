// Optional development compiler. TypeScript supplies the lexical symbol table.
// Only exports with a synchronous setup and render pair can be refreshed.
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
let ts,assignments
const quote=JSON.stringify
const has=(node,kind)=>node.modifiers?.some(m=>m.kind===kind)
const isPublic=node=>has(node,ts.SyntaxKind.ExportKeyword)&&!has(node,ts.SyntaxKind.DefaultKeyword)
const functionValue=node=>node&&(ts.isFunctionExpression(node)||ts.isArrowFunction(node))
const sync=node=>!has(node,ts.SyntaxKind.AsyncKeyword)&&!node.asteriskToken
function unwrap(node){
  while(node&&(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||
    ts.isNonNullExpression(node)||ts.isTypeAssertionExpression(node)||
    ts.isSatisfiesExpression(node)||ts.isExpressionWithTypeArguments(node)))node=node.expression
  return node
}
function bindings(name,out=[]){
  if(ts.isIdentifier(name))out.push(name)
  else for(const item of name.elements)if(!ts.isOmittedExpression(item))bindings(item.name,out)
  return out
}
// A return from setup bypasses registration. Ignore returns belonging to
// nested callbacks, which do not affect the surrounding control flow.
function exitsEarly(node){
  if(ts.isFunctionLike(node))return false
  return ts.isReturnStatement(node)||ts.forEachChild(node,exitsEarly)
}
function find(file){
  const exported=new Set(),values=new Map(),found=[],entries=[]
  for(const node of file.statements){
    if(ts.isExportDeclaration(node)){
      const spec=node.exportClause
      if(node.isTypeOnly&&node.moduleSpecifier)continue
      if(!spec||!ts.isNamedExports(spec))return
      if(node.moduleSpecifier)return
      for(const el of spec.elements){
        if(!ts.isIdentifier(el.name))continue
        const local=(el.propertyName??el.name).text
        if(!node.isTypeOnly&&!el.isTypeOnly)values.set(el.name.text,local)
        if(el.name.text===local)exported.add(local)
      }
    }
    if(!isPublic(node)||has(node,ts.SyntaxKind.DeclareKeyword))continue
    if(ts.isFunctionDeclaration(node)||ts.isClassDeclaration(node)){
      if(node.name)values.set(node.name.text,node.name.text)
    }else if(ts.isVariableStatement(node)){
      for(const item of node.declarationList.declarations){
        for(const id of bindings(item.name))values.set(id.text,id.text)
      }
    }else if(!ts.isTypeAliasDeclaration(node)&&!ts.isInterfaceDeclaration(node))return
  }
  for(const node of file.statements){
    if(has(node,ts.SyntaxKind.DefaultKeyword))continue
    const list=ts.isVariableStatement(node)?node.declarationList.declarations:ts.isFunctionDeclaration(node)?[node]:[]
    for(const decl of list){
      if(!decl.name||!ts.isIdentifier(decl.name))continue
      const name=decl.name.text
      if(!/^[A-Z]/.test(name)||!(isPublic(node)||exported.has(name)))continue
      let fn=node===decl?decl:unwrap(decl.initializer)
      let entry=false
      if(fn&&ts.isCallExpression(fn)&&ts.isIdentifier(fn.expression)&&fn.expression.text==='clientEntry'){
        entry=true
        fn=unwrap(fn.arguments[1])
        if(fn&&ts.isCallExpression(fn))fn=unwrap(fn.arguments[0])
      }
      if(!fn?.body||(!functionValue(fn)&&!ts.isFunctionDeclaration(fn))||!sync(fn))continue
      const block=ts.isBlock(fn.body)
      const ret=block?fn.body.statements.find(ts.isReturnStatement):undefined
      const render=block?ret?.expression:fn.body
      if(!functionValue(unwrap(render))||!sync(unwrap(render)))continue
      const item={fn,node,decl,name,entry,render,ret}
      ;(entry?entries:found).push(item)
    }
  }
  if(!found.length&&!entries.length)return
  return {all:[...found,...entries],values}
}
function symbols(file){
  const opts={noLib:true,noResolve:true,target:ts.ScriptTarget.Latest,jsx:ts.JsxEmit.Preserve}
  const host=ts.createCompilerHost(opts)
  host.getSourceFile=path=>path===file.fileName?file:undefined
  host.fileExists=path=>path===file.fileName
  host.readFile=path=>path===file.fileName?file.text:undefined
  return ts.createProgram([file.fileName],opts,host).getTypeChecker()
}
// Keep the original scope cells for future render functions. Any branch
// which can bypass registration makes the entire module unsafe to refresh.
function retained(item,checker){
  const {fn,ret}=item
  const locals=new Map(),hoisted=new Set(),late=new Set(),setup=[]
  const add=(name,readonly=false,unreachable=false)=>{
    for(const id of bindings(name)){
      const symbol=bindingFor(checker.getSymbolAtLocation(id))
      if(!symbol)continue
      if(unreachable)late.add(symbol)
      else locals.set(symbol,{key:id.text,readonly})
    }
  }
  for(const p of fn.parameters)if(p.name.getText()!=='this')add(p.name)
  function visitVars(node){
    if(ts.isFunctionLike(node)||ts.isClassLike(node)||ts.isModuleDeclaration(node))return
    if(ts.isVariableDeclarationList(node)&&!(node.flags&ts.NodeFlags.BlockScoped)){
      for(const field of node.declarations){
        add(field.name)
        if(node.pos>=ret.end)for(const id of bindings(field.name))hoisted.add(id.text)
      }
    }else ts.forEachChild(node,visitVars)
  }
  if(ret)for(const statement of fn.body.statements){
    const before=statement.end<=ret.pos
    if(before&&exitsEarly(statement))return
    if(before||ts.isFunctionDeclaration(statement))setup.push(statement)
    if(ts.isVariableStatement(statement)){
      const {flags,declarations}=statement.declarationList
      if(flags&ts.NodeFlags.BlockScoped)for(const d of declarations)add(d.name,!!(flags&ts.NodeFlags.Const),!before)
    }else if(statement.name&&ts.isIdentifier(statement.name)){
      if(ts.isFunctionDeclaration(statement))add(statement.name)
      if(ts.isClassDeclaration(statement)||ts.isEnumDeclaration(statement)||ts.isModuleDeclaration(statement))add(statement.name,false,!before)
    }
    visitVars(statement)
  }

  // Implicit arguments has one synthetic TypeScript symbol across the
  // program. Only arrows inherit the surrounding function's arguments.
  const usesArguments=node=>node.text==='arguments'&&!ts.isArrowFunction(fn)
    &&ts.findAncestor(node,p=>ts.isFunctionLike(p)&&!ts.isArrowFunction(p))===fn
  function unsafe(node){
    if(typeOnly(node))return
    if(ts.isCallExpression(node)){
      const target=unwrap(node.expression)
      if(ts.isIdentifier(target)&&target.text==='eval'&&!checker.getSymbolAtLocation(target))return true
    }
    if(ts.isIdentifier(node)){
      const symbol=valueSymbol(checker,node)
      if(late.has(symbol)&&(node.end<=ret.end||setup.some(s=>s.pos<=node.pos&&node.end<=s.end)))return true
      if(symbol&&usesArguments(node)&&!symbol.declarations&&symbol.name==='arguments')locals.set(symbol,{key:'arguments',readonly:true})
    }else return ts.forEachChild(node,unsafe)
  }
  if(fn.parameters.some(unsafe)||unsafe(fn.body))return
  return {locals,hoisted,setup,usesArguments}
}

function typeOnly(node){
  // Type arguments may decorate runtime expressions, including the
  // superclass expression of a class declared in the render closure.
  if(ts.isExpressionWithTypeArguments(node)){
    const clause=node.parent
    return ts.isHeritageClause(clause)&&
      (clause.token===ts.SyntaxKind.ImplementsKeyword||ts.isInterfaceDeclaration(clause.parent))
  }
  return ts.isTypeNode(node)
}

function bindingFor(symbol){
  // Type inference for a default parameter can instantiate a named
  // function expression. Its transient symbol shares the same declaration.
  return symbol?.valueDeclaration??symbol
}
function valueSymbol(checker,node){
  if(node.parent.tagName===node&&/^[a-z]/.test(node.text))return
  const shorthand=ts.isShorthandPropertyAssignment(node.parent)&&node.parent.name===node
  if(!shorthand&&ts.isDeclarationName(node))return
  return bindingFor(shorthand?checker.getShorthandAssignmentValueSymbol(node.parent):checker.getSymbolAtLocation(node))
}

function inferredName(node){
  const value=unwrap(node)
  return ts.isArrowFunction(value)||(!value.name&&(ts.isFunctionExpression(value)||ts.isClassExpression(value)))
}

// Each source fragment is [text, source offset, replaced]. A replacement
// points at its authored identifier. Purely generated scaffolding has no
// offset and must not inherit mappings from the preceding expression.
function rewrite(file,nodes,checker,resolve){
  if(!nodes.length)return []
  const start=nodes[0].getStart(file),end=nodes.at(-1).end
  const changes=[]
  function visit(node){
    if(typeOnly(node))return
    if(!ts.isIdentifier(node))return ts.forEachChild(node,visit)
    const value=resolve(valueSymbol(checker,node),node)
    if(!value)return
    let parent=node.parent,expr=node
    while(parent.expression===expr&&unwrap(parent)===node){
      expr=parent
      parent=parent.parent
    }
    let replacement=value,right
    if(ts.isShorthandPropertyAssignment(parent)&&parent.name===node){
      // A computed key also preserves the shorthand meaning of __proto__.
      replacement='['+quote(node.text)+']: '+value
      right=parent.objectAssignmentInitializer
    }else if((ts.isCallExpression(parent)&&parent.expression===expr)||
      (ts.isTaggedTemplateExpression(parent)&&parent.tag===expr)){
      replacement='(0, '+value+')'
    }else if(ts.isBinaryExpression(parent)&&parent.left===expr&&assignments.has(parent.operatorToken.kind)){
      right=parent.right
    }
    changes.push({start:node.getStart(file),end:node.end,text:replacement})
    if(right&&inferredName(right)){
      // A property write loses the name inferred for an anonymous function
      // or class. Initialise a computed property to keep native inference.
      const key=quote(node.text)
      const a=right.getStart(file),b=right.end
      changes.push({start:a,end:a,text:'({['+key+']:'},{start:b,end:b,text:'})['+key+']',inner:a})
    }
  }
  for(const node of nodes)visit(node)
  let cursor=start
  const parts=[]
  for(const edit of changes.sort((a,b)=>a.start-b.start||a.end-b.end||(b.inner??0)-(a.inner??0))){
    if(cursor<edit.start)parts.push([file.text.slice(cursor,edit.start),cursor])
    parts.push(edit.end===edit.start?[edit.text]:[edit.text,edit.start,true])
    cursor=edit.end
  }
  if(cursor<end)parts.push([file.text.slice(cursor,end),cursor])
  return parts
}
function hash(value){
  let h=0
  for(let i=0;i<value.length;i++)h=(Math.imul(h,31)+value.charCodeAt(i))|0
  return 'h'+Math.abs(h).toString(36)
}

function callParameters(fn,id){
  // Preserve Function.length without evaluating parameter defaults twice.
  const params=[]
  for(const arg of fn.parameters){
    if(arg.name.getText()==='this')continue
    if(arg.initializer||arg.dotDotDotToken)break
    params.push(id+'Arg'+params.length)
  }
  return params.join(',')
}
function serverImplementation(file,fn,id,checker,self){
  // Declarations resolve through the public wrapper. Only named function
  // expressions have an additional immutable name scope of their own.
  if(!self){
    if(!ts.isFunctionDeclaration(fn))return [[fn.getText(file),fn.getStart(file)]]
    return [['function '+id+'Impl'],[file.text.slice(fn.name.end,fn.end),fn.name.end]]
  }
  const resolve=symbol=>symbol===self?id+'Self.'+fn.name.text:undefined
  return [['function '+id+'Impl('],...rewrite(file,fn.parameters,checker,resolve),[') '],
    ...rewrite(file,[fn.body],checker,resolve)]
}

function compileSetup(file,item,checker,id,rt,refresh,url,retained,self){
  const {fn,ret,render,name}=item
  const scope=id+'Scope',handle=id+'Handle',wrapper=id+'Wrapper'
  const {locals,hoisted,setup,usesArguments}=retained
  const own=self?fn.name.text:''
  const params=fn.parameters.length?file.text.slice(fn.parameters[0].getStart(file),fn.parameters.at(-1).end):''
  const beforeReturn=ret?file.text.slice(fn.body.getStart(file)+1,ret.getStart(file)):''
  const later=ret?setup.filter(s=>s.pos>=ret.end).map(s=>s.getText(file)):[]
  const signature=hash([params,own,beforeReturn,...later].join('\n'))
  const token=quote(hoisted.size?hash([signature,...hoisted].join('\n')):signature)
  const key=url+','+quote(name)
  let usedSelf=false
  const selfBinding=symbol=>{
    if(self&&symbol===self){
      usedSelf=true
      return id+'Self.'+own
    }
  }
  const arrow=ts.isArrowFunction(fn),args=arrow?id+'Args':'arguments'
  const segments=[[
    (arrow?'const '+id+'=(...'+args+')=>{\n':'function '+id+'(){\n')+
    'const '+handle+'='+rt+'.getComponentHandleForHmr('+args+'[0],'+key+');\n'+
    'const '+scope+'='+rt+'.getComponentHmrState('+handle+');\n'+
    'if('+rt+'.setupComponentForHmr('+handle+','+scope+','+key+','+token+',()=>{\n'+
    (arrow?'((':'(function (')
  ],...rewrite(file,fn.parameters,checker,selfBinding),[arrow?')=>{\n':'){\n']]
  for(const statement of setup)segments.push(...rewrite(file,[statement],checker,selfBinding),['\n'])
  if(hoisted.size)segments.push(['var '+[...hoisted].join(',')+';\n'])
  const expression=rewrite(file,[render],checker,(symbol,node)=>{
    if(selfBinding(symbol))return scope+'.'+own
    const binding=locals.get(symbol)
    if(binding&&(binding.key!=='arguments'||usesArguments(node)))return scope+'.'+binding.key
  })
  if(usedSelf)locals.set(self,{key:own,readonly:true})
  segments.push([';\n'])
  for(const [symbol,{key:k,readonly}] of locals){
    const getter=symbol===self?id+'Self.'+own:k
    const setter=readonly?'':','+id+'Value=>{'+k+'='+id+'Value}'
    segments.push([rt+'.retainComponentHmrBinding('+scope+','+quote(k)+',()=>'+getter+setter+');\n'])
  }
  segments.push([
    (arrow?' })(...'+args+')':' }).apply(this,arguments)')+'\n},'+wrapper+'))return ()=>null;\n'+
    rt+'.registerComponentRenderForHmr('+refresh+','+key+','+handle+','
  ],...expression,[','+wrapper+');\nreturn function(...args){return '+rt+'.callComponentRenderForHmr('+handle+',...args)}\n};\n'])
  return {segments,token}
}

function output(file,changes,sourceName,mapped){
  const map=mapped?new (require('source-map-js').SourceMapGenerator)():null
  map?.setSourceContent(sourceName,file.text)
  let code='',line=1,column=0,cursor=0,authored=false
  function write(value,offset,replaced=false){
    if(!value)return
    if(map){
      if(offset==null&&authored)map.addMapping({generated:{line,column}})
      const origin=offset==null?null:file.getLineAndCharacterOfPosition(offset)
      let row=origin?origin.line+1:0,col=origin?.character??0
      for(let i=0;i<value.length;i++){
        const ch=value.charCodeAt(i)
        if(ch===10||ch===13||ch===0x2028||ch===0x2029){
          if(ch===13&&value.charCodeAt(i+1)===10)i++
          line++
          row++
          column=col=0
          authored=false
          continue
        }
        if(origin&&(!replaced||i===0)){
          map.addMapping({generated:{line,column},source:sourceName,original:{line:row,column:col}})
        }
        authored=!!origin
        column++
        col++
      }
    }
    code+=value
  }
  for(const {start,end,parts} of changes.sort((a,b)=>a.start-b.start||a.end-b.end)){
    if(start<cursor)throw Error('overlapping component edits')
    write(file.text.slice(cursor,start),cursor)
    for(const segment of parts)write(...segment)
    cursor=end
  }
  write(file.text.slice(cursor),cursor)
  return {code,map:map?.toString()??null}
}
function accepts(browser,data,rt,refresh,url,id){
  const names=quote(data.all.map(x=>x.name))
  const entries=quote(data.all.filter(x=>x.entry).map(x=>x.name))
  const previous=[...data.values].map(([key,name])=>'['+quote(key)+']:'+name).join(',')
  return `
const ${id}=import.meta.hot&&{${previous}};
if(import.meta.hot){
  const hot=import.meta.hot,key=${url},names=${names},entries=${entries}
  const old=hot.data.componentNamesByModuleUrl?.[key]
  const prior=hot.data.clientEntryNamesByModuleUrl?.[key]
  const different=(a,b)=>a&&(a.length!==b.length||a.some((v,i)=>v!==b[i]))
  const invalid=different(old,names)?'Updated component module changed its exports':
    different(prior,entries)?'Updated component module changed its client entries':null
  if(invalid)hot.invalidate(invalid)
  else{
    hot.data.clientEntryNamesByModuleUrl={...hot.data.clientEntryNamesByModuleUrl,[key]:entries}
    hot.data.componentNamesByModuleUrl={...hot.data.componentNamesByModuleUrl,[key]:names}
  }
  const before=${id}
  import.meta.hot.accept(next=>{
    if(invalid)return
    if(!next||typeof next!=='object')return hot.invalidate('Updated component module did not evaluate to an object')
    const message=${rt}.getComponentModuleInvalidationMessage(next,before,names)
    if(message)return hot.invalidate(message)
    ${browser?rt+'.updateComponentModuleForHmr('+refresh+',key,next)':''}
  })
}`
}

function transform(source,options,browser){
  // Loading a runtime or inspecting this module must work without a compiler.
  ts??=require('typescript')
  assignments??=new Set([ts.SyntaxKind.EqualsToken,ts.SyntaxKind.BarBarEqualsToken,
    ts.SyntaxKind.AmpersandAmpersandEqualsToken,ts.SyntaxKind.QuestionQuestionEqualsToken])
  const unchanged={code:source,map:null,transformed:false,componentNames:[]}
  const file=ts.createSourceFile('view.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
  if(file.parseDiagnostics.length)return unchanged
  const data=find(file)
  if(!data)return unchanged
  const {moduleUrl,importSource}=options
  let prefix='__plasma'
  while(source.includes(prefix))prefix+='_'
  const url=quote(moduleUrl),rt=prefix+'Runtime',refresh=prefix+'Refresh'
  const checker=browser||data.all.some(x=>ts.isFunctionExpression(x.fn)&&x.fn.name)?symbols(file):null
  const changes=[]
  const insert=(pos,...parts)=>changes.push({start:pos,end:pos,parts})
  const runtime=options.runtime??importSource+'/component-hmr/runtime/'+(browser?'browser':'server')
  const refreshPath=options.refresh??importSource+'/component/dev/refresh'
  const header='import {__componentHmr'+(browser?'Browser':'Server')+'Runtime__ as '+rt+'} from '+quote(runtime)+';\n'+
    (browser?'import * as '+refresh+' from '+quote(refreshPath)+';\n':'')
  insert(source.startsWith('#!')?source.indexOf('\n')+1:0,[header])
  const wrappers=[]
  for(const [index,item] of data.all.entries()){
    const {fn,node,name}=item
    const id=prefix+index,ref=id+'Wrapper'
    const self=ts.isFunctionExpression(fn)&&fn.name?fn:null
    const bindings=(browser||self)&&retained(item,checker)
    if((browser||self)&&!bindings)return unchanged
    const key=url+','+quote(name)
    const display=fn.name?.text??name
    const wrapper='function '+display+'('+callParameters(fn,id)+'){return '+rt+'.getCurrentComponentForHmr('+key+','+ref+').apply(void 0,arguments)}'
    const wrapped=self&&item.entry
    wrappers.push(ref)
    insert(node.getStart(file),['let '+ref+(wrapped?','+id+'Original':'')+';\n'])
    let register
    if(browser){
      const {segments,token}=compileSetup(file,item,checker,id,rt,refresh,url,bindings,self)
      insert(node.getStart(file),...segments)
      register=refresh+','+key+','+id+','+token+','+ref
    }else{
      insert(node.getStart(file),['const '+id+'='],...serverImplementation(file,fn,id,checker,self),[';\n'])
      register=key+','+id+','+ref
    }
    const isDecl=ts.isFunctionDeclaration(fn)
    const start=isDecl?fn.getChildren(file).find(n=>n.kind===ts.SyntaxKind.FunctionKeyword).getStart(file):fn.getStart(file)
    changes.push({start,end:fn.end,parts:[[wrapped?'('+id+'Original='+wrapper+')':wrapper]]})
    // The entry factory can decorate its argument. A named setup refers to
    // that argument, while the runtime tracks the factory's exported value.
    const selfObject=self?'const '+id+'Self={get '+display+'(){return '+(wrapped?id+'Original':ref)+'}};\n':''
    insert(node.end,['\n;'+ref+'='+name+';\n'+selfObject+rt+'.registerComponentForHmr('+register+');\n'])
  }
  const componentNames=data.all.map(x=>x.name)
  const end=accepts(browser,data,rt,refresh,url,prefix+'Previous')+
    '\n'+rt+'.commitComponentModuleForHmr(['+wrappers.join(',')+']);\n'
  insert(source.length,[end])
  return {...output(file,changes,moduleUrl,options.sourceMap),transformed:true,componentNames}
}
export const transformComponentsForBrowser=(source,options)=>transform(source,options,true)
export const transformComponentsForServer=(source,options)=>transform(source,options,false)
