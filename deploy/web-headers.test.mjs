// The headers nginx sends with the web app, and the page they must fit.
//   node --test deploy/web-headers.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const nginx = read('frontend/nginx.conf.template')

test('the content policy allows nothing inline and no other origin', () => {
  const policies = [...nginx.matchAll(/add_header Content-Security-Policy "([^"]+)" always;/g)]
  assert.equal(policies.length, 1)
  const directives = Object.fromEntries(
    policies[0][1].split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/)
      return [name, values.join(' ')]
    }),
  )
  assert.equal(directives['default-src'], "'self'")
  assert.equal(directives['script-src'], "'self'")
  assert.equal(directives['style-src'], "'self'")
  assert.equal(directives['object-src'], "'none'")
  assert.equal(directives['frame-ancestors'], "'none'")
  assert.doesNotMatch(policies[0][1], /unsafe|https?:|\*/)
})

test('only files with a hash in their name are kept without asking again', () => {
  const [, rules] = nginx.match(/map \$uri \$pos_cache_control \{(.*?)\n\}/s)
  assert.match(rules, /default +"no-cache";/)
  assert.deepEqual(
    [...rules.matchAll(/^ +(\S+) +"public, max-age=31536000, immutable";$/gm)].map(([, uri]) => uri),
    ['~^/assets/'],
  )
})

test('no location adds a header of its own: it would lose the policy', () => {
  // Server-level lines are indented by four spaces, those of a location by eight.
  assert.deepEqual(nginx.match(/^ {5,}add_header .*$/gm) ?? [], [])
})

test('the page has no inline script, style or handler', () => {
  const html = read('frontend/index.html')
  for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(attributes, /\bsrc="\//)
    assert.equal(body.trim(), '')
  }
  assert.doesNotMatch(html, /<style\b|\sstyle=|\son[a-z]+=/i)
})
