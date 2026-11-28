// Fails when the built app grows past its size budget. Run after `npm run build`.
//
// Why it matters here: the app is installed on tills (a PWA), often on slow shop internet. An
// update re-downloads every file whose content changed. The app's own code changes with every
// release, so it is kept in a small file of its own; the libraries change rarely and stay in
// files the device already has. A library pulled into the app's file by accident, or a new
// heavy dependency, shows up here before it reaches a shop.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const KB = 1024
/** Sizes are of the minified files, before compression. */
const budget = {
  // The app's own code that every page needs: what a release usually changes.
  entry: 150 * KB,
  // Any single file. The charts library is the largest today (about 430 kB).
  chunk: 500 * KB,
  // All JavaScript together: what a device downloads when the app is first installed.
  total: 1450 * KB,
}

const dir = join(import.meta.dirname, '..', 'dist', 'assets')
let files
try {
  files = readdirSync(dir).filter((name) => name.endsWith('.js'))
} catch {
  console.error('No build found in dist/. Run `npm run build` first.')
  process.exit(2)
}

const sizes = files
  .map((name) => ({ name, bytes: statSync(join(dir, name)).size }))
  .sort((a, b) => b.bytes - a.bytes)
const total = sizes.reduce((sum, file) => sum + file.bytes, 0)
const entry = sizes.find((file) => /^index-.*\.js$/.test(file.name))
const kb = (bytes) => `${(bytes / KB).toFixed(0)} kB`

const problems = []
if (!entry) problems.push('The entry file (assets/index-*.js) was not found.')
else if (entry.bytes > budget.entry)
  problems.push(
    `The entry file ${entry.name} is ${kb(entry.bytes)}; the budget is ${kb(budget.entry)}. Has a library ended up in the app's own file? See manualChunks in vite.config.ts.`,
  )
for (const file of sizes) {
  if (file.bytes > budget.chunk)
    problems.push(`${file.name} is ${kb(file.bytes)}; no file may be over ${kb(budget.chunk)}.`)
}
if (total > budget.total)
  problems.push(`All JavaScript is ${kb(total)}; the budget is ${kb(budget.total)}.`)

for (const file of sizes.slice(0, 8)) console.log(`${kb(file.bytes).padStart(8)}  ${file.name}`)
console.log(
  `${kb(total).padStart(8)}  all ${sizes.length} JavaScript files (entry ${entry ? kb(entry.bytes) : '?'})`,
)

if (problems.length) {
  console.error('\nOver budget:\n- ' + problems.join('\n- '))
  process.exit(1)
}
console.log('Within budget.')
