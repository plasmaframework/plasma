// Reuse only the browser scenarios. The Node test runners, bundlers and
// package installation helpers never execute in the Blood comparisons.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const result = {}
for (const [id, [area, name]] of Object.entries(JSON.parse(readFileSync(0, 'utf8')))) {
  assert.match(area, /^[a-z-]+$/)
  assert.match(id, /^[a-zA-Z0-9]+$/)
  const file = 'ui-' + area + '.test.mjs'
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  assert.equal(tree.parseDiagnostics.length, 0)
  const declarations = tree.statements.filter(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name)
  assert.equal(declarations.length, 1, file + ' ' + name)
  result[id] = declarations[0].getText(tree)
}
process.stdout.write(JSON.stringify(result))
