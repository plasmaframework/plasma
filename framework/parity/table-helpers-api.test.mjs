import assert from 'node:assert/strict'
import {test} from 'node:test'
import {DatabaseSync} from 'node:sqlite'
import * as pin from 'remix/data-table'
import * as pinOps from 'remix/data-table/operators'
import * as pinSql from 'remix/data-table/sql-helpers'
import * as query from '../src/table-query.js'
import {bindQueryRuntime,querySnapshot} from './node_modules/@remix-run/data-table/dist/lib/query.js'
import * as local from '../src/table-common.js'
import * as ops from '../src/table-operators.js'
import * as sql from '../src/table-sql-helpers.js'
import {getPredicateColumns,isPredicate,normalizeWhereInput} from '../src/table-predicates.js'

function column(api,name) {
  const [tableName,columnName] = name.split('.')
  return {kind:'column',[api.columnMetadataKey]:{tableName,columnName,qualifiedName:name}}
}
function table(api,name) { return {[api.tableMetadataKey]:{name}} }

function trace(api,op,compile,dialect) {
  const bindings = [], calls = []
  const quote = dialect==='mysql' ? String.fromCharCode(96) : '"'
  const ctx = {
    quoteIdentifier(text) {
      calls.push(['quote',text])
      return quote+text.replaceAll(quote,quote+quote)+quote
    },
    bindValue(value) {
      assert.equal(this,ctx)
      calls.push(['bind',value])
      return dialect==='postgres'?'$'+bindings.push(value):(bindings.push(value),'?')
    },
    ilike:dialect==='postgres'?'ilike':'lower-like'
  }
  const id = column(api,'items.id'), foreign = column(api,'details.id')
  const nodes = []
  for (const key of ['eq','ne','gt','lt','gte','lte']) {
    for (const field of ['name','items.id',id,'name.column-name']) {
      for (const value of [null,undefined,1,false,'hello','details.id',foreign]) nodes.push(op[key](field,value))
    }
  }
  const keys = Object.create(null)
  keys.type = 'logical'
  keys.__proto__ = 'literal'
  keys[17] = 5
  nodes.push(op.between(id,0,2),op.isNull(id),op.notNull(id),op.and(),op.or(),
    op.and(op.or(op.eq('x',2),op.lt(id,0)),keys,{},null,false),
    op.like('items.label','x%'),op.ilike('items.label','App_'),
    op.inList(id,[]),op.notInList(id,[]),op.notInList(id,[1,'1',null]),op.inList(id,[0,2]))
  const expressions = nodes.map(node=>compile.compilePredicate(node,ctx))
  const empty = [
    compile.compileWhereClause([],ctx), compile.compileHavingClause([],ctx),
    compile.compileGroupByClause([],ctx),compile.compileOrderByClause([],ctx),
    compile.compileReturningClause(undefined,ctx),compile.compileReturningClause([],ctx),
    compile.compileReturningClause('*',ctx),compile.compileLimitOffsetClause(undefined,undefined,ctx)
  ]
  const full = [
    compile.compileFromClause(table(api,'public.items'),['left','right','full'].map(type=>({
      table:table(api,'details'),type,on:op.eq(id,foreign)
    })),ctx),
    compile.compileWhereClause(nodes.slice(-3),ctx),
    compile.compileHavingClause(nodes.slice(-5),ctx),
    compile.compileGroupByClause(['x','items.a.b','items.*','*'],ctx),
    compile.compileOrderByClause([{column:'q".y',direction:'aSc'},{column:'d',direction:'DESC'}],ctx),
    compile.compileLimitOffsetClause(0,2,ctx),compile.compileLimitOffsetClause(undefined,0,ctx),
    compile.compileReturningClause(['id','*','items.col'],ctx)
  ]
  return {nodes,expressions,bindings,calls,empty,full}
}

test('table predicates, columns, placeholders and dialect hooks match in three dialects',()=>{
  for (const [actual,reference] of [[ops,pinOps],[sql,pinSql]]) {
    assert.deepEqual(Object.keys(actual),Object.keys(reference))
    for (const name of Object.keys(reference)) assert.equal(actual[name].length,reference[name].length,name)
  }
  for (const dialect of ['mysql','sqlite','postgres']) {
    const expected = trace(pin,pinOps,pinSql,dialect)
    assert.equal(expected.expressions.length,180)
    assert.deepEqual(trace(local,ops,sql,dialect),expected)
  }
})

test('operator identity distinguishes ordinary filter columns from branded nodes',()=>{
  const input = [2,1]
  const predicate = ops.inList('song',input)
  input[0] = 10
  assert.deepEqual(predicate.value,[2,1])
  assert(Object.isFrozen(predicate.value))
  assert(Object.isFrozen(predicate))
  assert(isPredicate(predicate))
  assert(!isPredicate({...predicate}))
  assert(!isPredicate(pinOps.eq('x',1)))
  assert.equal(normalizeWhereInput(predicate),predicate)
  const tree = ops.and(predicate,ops.eq('a.x',column(local,'b.y')),{type:'comparison',operator:'in'})
  assert.deepEqual(getPredicateColumns(tree),['song','a.x','b.y','type','operator'])
  assert(Object.isFrozen(tree.predicates))
  for(const value of [[],new Date(),Object.create({a:1}),true,'abc']) {
    const error = fn=>{try{fn(value)}catch(e){return [e.name,e.code,e.message]}assert.fail()}
    assert.deepEqual(error(ops.or),error(pinOps.or))
    assert.throws(()=>ops.or(value),local.DataTableQueryError)
  }
})

test('quoted names, own keys, literals and malformed clauses match',()=>{
  const escaped = name=>'"'+name.replaceAll('"','""')+'"'
  for (const name of ['','*','a..b','a.b.*','a"b','*.*','__proto__']) {
    assert.equal(sql.quotePath(name,escaped),pinSql.quotePath(name,escaped))
    const ref = {name,schema:'one.two'}
    assert.equal(sql.quoteTableRef(ref,escaped),pinSql.quoteTableRef(ref,escaped))
  }
  const first = Object.assign(Object.create({inherited:1}),{c:2,b:1})
  const rows = [first,{c:3,d:4,'7':'seven'},JSON.parse('{"__proto__":"key"}')]
  assert.deepEqual(sql.collectColumns(rows),pinSql.collectColumns(rows))
  for (const value of [undefined,null,false,true,"O'Brien",0,-0,1e-10,123456789123456789n,new Date(5)]) {
    for (const opts of [{},{booleansAsIntegers:true}]) assert.equal(sql.quoteLiteral(value,opts),pinSql.quoteLiteral(value,opts))
  }
  for (const api of [sql,pinSql]) {
    for(const bad of ['aſc','ASC ','ascending',null,5]) assert.throws(()=>api.compileOrderByDirection(bad),TypeError)
    for(const operator of ['constructor','__proto__','bogus']) {
      assert.throws(()=>api.compilePredicate({type:'comparison',column:'label',operator},{quoteIdentifier:escaped}),/Unsupported predicate/)
    }
    assert.throws(()=>api.compilePredicate({type:'unsupported'},{}),/Unsupported predicate/)
    assert.throws(()=>api.compilePredicate(ops.eq('x',1),{quoteIdentifier:escaped,bindValue(){throw Error('bad value')}}),/bad value/)
  }
})

test('compiled joins and filters execute with values supplied only via SQLite bindings',()=>{
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("create table items(id integer,name text);create table details(item integer,tag text);insert into items values (1,'Blue'),(2,'Amber');insert into details values (1,'new'),(2,'old')")
    for (const [api,op,compile] of [[pin,pinOps,pinSql],[local,ops,sql]]) {
      const args = []
      const ctx = {quoteIdentifier:x=>'"'+x+'"',bindValue(v){args.push(v);return '?'}}
      const join = {type:'left',table:table(api,'details'),on:op.eq('items.id',column(api,'details.item'))}
      const statement = 'select name,tag'+compile.compileFromClause(table(api,'items'),[join],ctx)+
        compile.compileWhereClause([op.and(op.ilike('name','b%'),op.notInList('tag',["a'b",'old']))],ctx)+
        compile.compileOrderByClause([{column:'items.id',direction:'asc'}],ctx)+compile.compileLimitOffsetClause(1,0,ctx)
      assert.deepEqual(args,['b%',"a'b",'old',1,0])
      assert.deepEqual(db.prepare(statement).all(...args).map(row=>({...row})),[{name:'Blue',tag:'new'}])
    }
  } finally { db.close() }
})

function plans(api,op,impl) {
  const albums = table(api,'albums'), tracks = table(api,'tracks')
  albums[api.tableMetadataKey].columns = {id:{},name:{},active:{}}
  tracks[api.tableMetadataKey].columns = {id:{},album:{},song:{}}
  const base = impl.query(albums)
  const id = column(api,'albums.id')
  const joined = base.leftJoin(tracks,op.eq(id,column(api,'tracks.album')))
  const ordered = base.where({active:true}).orderBy(id,'desc').offset(0).limit(3)
  const complete = joined.select({artist:'name',track:column(api,'tracks.song')}).groupBy(id)
    .having(op.gt(id,0)).distinct().with({extra:true}).where(op.or({name:'test'},op.isNull('song')))
    .orderBy('name').limit(0).offset(1)
  const values = {name:'original'}, target = ['id'], patch = {name:'updated'}
  const plan = ordered.update(values,{returning:'*'})
  const upsert = base.upsert(values,{update:patch,conflictTarget:target})
  values.name = 'later'
  patch.name = 'changed'
  target.length = 0
  const cases = [base,joined,ordered,complete,plan,upsert,base.first(),base.find({id:1}),
    base.count(),base.exists(),base.insert(values),base.insertMany([values]),ordered.delete(),
    base.select('name','id'),base.select({}),base.rightJoin(tracks,op.eq(id,column(api,'tracks.id')))]
  const calls = []
  const snapshot = q => {
    const {plan,state} = q[impl.querySnapshot]()
    return {plan,state:{...state,joins:state.joins.map(j=>({...j,table:j.table===tracks?'tracks':'albums'}))}}
  }
  const runtime = {exec(q){calls.push(snapshot(q));return calls.length}}
  const bound = ordered[impl.bindQueryRuntime](runtime)
  assert.equal(bound.all(),1)
  assert.equal(bound.first(),2)
  assert.equal(bound.update(values),3)
  const errors = []
  for (const invoke of [()=>base.all(),()=>joined.where({id:2}),()=>joined.having({bad:4}),
    ()=>base.join(tracks,{id:1}),()=>base.where(op.eq('other',5)),()=>base.join(tracks,op.eq(id,column(api,'tracks.unknown'))),
    ...['insert','insertMany','upsert','update','delete'].map(name=>()=>complete[name]({}))]) {
    assert.throws(invoke,error=>{
      errors.push([error.name,error.code,error.message])
      return error instanceof api.DataTableQueryError
    })
  }
  return {calls,errors,cases:cases.map(snapshot)}
}

test('unbound and bound query plans preserve branches, write snapshots and ordered modifier diagnostics',()=>{
  const expected = plans(pin,pinOps,{...pin,bindQueryRuntime,querySnapshot})
  assert.deepEqual(plans(local,ops,query),expected)
  assert.equal(expected.cases[4].plan.changes.name,'original')
  assert.deepEqual(expected.cases[5].plan.options.conflictTarget,['id'])
  assert.equal(expected.cases[0].state.where.length,0)
})

test('SQL tags interpolate only same-instance fragments, preserve list order and bind application objects',()=>{
  function statements({rawSql,sql}) {
    const external = {text:'fragment',values:[]}
    const fragment = rawSql('name = ?',['雪'])
    const statement = sql`select * from records where ${fragment} and id in ${[2,3,[4,5]]} and body = ${external}`
    assert.throws(()=>sql`select ${[1,[]]}`,TypeError)
    return statement
  }
  const expected = statements(pin)
  assert.deepEqual(statements(query),expected)
  assert.deepEqual(expected.values,['雪',2,3,4,5,{text:'fragment',values:[]}])
  const other = pin.rawSql('one')
  assert.deepEqual(query.sql`select ${other}`,{text:'select ?',values:[other]})
})
