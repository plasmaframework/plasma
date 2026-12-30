import {execFileSync} from 'node:child_process'
import {test} from 'node:test'

test('installed Fetch matcher follows the pinned route corpus and browser results', () => {
  execFileSync(process.execPath, ['package-pattern.mjs', '--browsers'], {
    cwd: new URL('.', import.meta.url),
    stdio: 'inherit',
  })
})
