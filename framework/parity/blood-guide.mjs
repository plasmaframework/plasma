// Compile only the specified guide blocks in memory. Scripts and the
// development compiler stay outside the compiled Blood application.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import ts from 'typescript'

const {name, sha256, count, blocks, extra = {}} = JSON.parse(readFileSync(0, 'utf8'))
assert.match(name,/^\d\d-[a-z-]+\.md$/)
const source = readFileSync(new URL('node_modules/remix/guides/'+name,import.meta.url),'utf8')
assert.equal(createHash('sha256').update(source).digest('hex'),sha256)
const matches = [...source.matchAll(/^\`\`\`([^\n]*)\n([\s\S]*?)\n\`\`\`/gm)]
assert.equal(matches.length,count)
const output = {}
for(const [file,index] of Object.entries(blocks)){
  const [,lang,example] = matches[index]
  assert.match(lang,/^(ts|tsx)\b/)
  const {before='',after=''} = extra[file] ?? {}
  const code = before + '\n' + example + '\n' + after
  const result = ts.transpileModule(code,{fileName:file + (lang.startsWith('tsx')?'.tsx':'.ts'),
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,
      jsx:ts.JsxEmit.ReactJSX,jsxImportSource:'remix/component'},reportDiagnostics:true})
  assert.equal(result.diagnostics.length,0,JSON.stringify(result.diagnostics.map(d=>d.messageText)))
  output[file]=result.outputText
}
console.log(JSON.stringify(output))
