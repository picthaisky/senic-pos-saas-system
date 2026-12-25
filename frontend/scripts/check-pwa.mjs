// Can a phone install the built app? Run after the build: node scripts/check-pwa.mjs [dist]
//
// A browser says nothing when a picture is missing or is not of the size the manifest claims: it
// only stops offering to install the app, or shows it without the picture. This says it before a
// release does. Every Senic product has the same file (senic-tenants-platform
// deploy/compare-contracts.mjs --with-app-files).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The size of a PNG, and whether it may be see-through. Null for any other file. */
function readPng(path) {
  const bytes = readFileSync(path)
  if (bytes.length < 33 || bytes.toString('latin1', 1, 4) !== 'PNG') return null
  const [width, height, colours] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[25]]
  const alpha = colours === 4 || colours === 6 || bytes.includes('tRNS')
  return { width, height, sizes: `${width}x${height}`, alpha }
}

/** The attributes of every tag of this name in a page. */
function tagsOf(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gs'))].map(([, inside]) =>
    Object.fromEntries(
      [...inside.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]),
    ),
  )
}

/** What keeps the app in this folder from being installed as intended, one line each. */
export function problemsOf(dir) {
  const problems = []
  const need = (ok, problem) => ok || problems.push(problem)
  const page = join(dir, 'index.html')
  if (!existsSync(page)) return [`no index.html in ${dir}: build the app first`]
  const html = readFileSync(page, 'utf8')
  const links = tagsOf(html, 'link')
  const meta = (name) => tagsOf(html, 'meta').find((tag) => tag.name === name)?.content

  const address = links.find(({ rel }) => rel === 'manifest')?.href
  if (!address || !existsSync(join(dir, address))) return ['the page names no manifest that exists']
  const manifest = JSON.parse(readFileSync(join(dir, address), 'utf8'))

  /** A picture of the manifest or the page: there, a PNG, and of the size that is claimed. */
  const picture = (what, src, sizes) => {
    const path = join(dir, src.split('?')[0])
    const png = existsSync(path) ? readPng(path) : null
    need(png, `${what}: ${src} is not there, or is no PNG`)
    need(!png || png.sizes === sizes, `${what}: ${src} is ${png?.sizes}, not ${sizes}`)
    return png
  }

  // ---------- The manifest and the page say the same ----------
  for (const name of ['id', 'name', 'short_name', 'description', 'start_url', 'scope', 'lang'])
    need(manifest[name], `the manifest has no ${name}`)
  need(manifest.display === 'standalone', 'the manifest does not ask for a window of its own')
  for (const name of ['theme_color', 'background_color'])
    need(/^#[\da-f]{6}$/i.test(manifest[name]), `the manifest has no ${name}`)
  need(tagsOf(html, 'html')[0]?.lang === manifest.lang, 'page and manifest differ in language')
  need(meta('description') === manifest.description, 'page and manifest differ in description')
  need(
    tagsOf(html, 'meta').some(
      (tag) => tag.name === 'theme-color' && tag.content === manifest.theme_color,
    ),
    'page and manifest differ in theme colour',
  )
  // The name under the icon on an iPhone or iPad.
  need(
    meta('apple-mobile-web-app-title') === manifest.short_name,
    'page and manifest differ in the short name (apple-mobile-web-app-title)',
  )
  need(meta('viewport')?.includes('viewport-fit=cover'), 'the page has no viewport-fit=cover')

  // ---------- Icons ----------
  const icons = manifest.icons ?? []
  for (const icon of icons) if (icon.type !== 'image/svg+xml') picture('icon', icon.src, icon.sizes)
  const has = (sizes, purpose) =>
    icons.some((icon) => icon.sizes === sizes && (icon.purpose ?? 'any') === purpose)
  need(has('192x192', 'any') && has('512x512', 'any'), 'icons of 192 and 512 are needed')
  // Of its own: one picture for both is either cut by the phone's shape or too small elsewhere.
  need(has('512x512', 'maskable'), 'an icon of 512 only for "maskable" is needed')
  const apple = links.find(({ rel }) => rel === 'apple-touch-icon')?.href
  need(apple, 'the page names no apple-touch-icon')
  if (apple) {
    const png = picture('apple-touch-icon', apple, '180x180')
    need(!png?.alpha, 'apple-touch-icon: what is see-through turns black on an iPhone')
  }

  // ---------- Shortcuts: a long press on the icon ----------
  for (const { name, url, icons: own = [] } of manifest.shortcuts ?? []) {
    need(name && url?.startsWith(manifest.scope), `the shortcut ${name} leaves the app`)
    for (const icon of own) picture(`shortcut ${name}`, icon.src, icon.sizes)
  }

  // ---------- Pictures of the app in Chrome's question (developer.chrome.com, richer install) ----------
  const ratios = { narrow: new Set(), wide: new Set() }
  for (const { src, sizes, form_factor: form, label } of manifest.screenshots ?? []) {
    need(label, `screenshot ${src} has no label`)
    const png = picture('screenshot', src, sizes)
    if (!png) continue
    const [short, long] = [png.width, png.height].sort((a, b) => a - b)
    need(short >= 320 && long <= 3840, `screenshot ${src}: a side must be 320 to 3840 pixels`)
    need(long <= short * 2.3, `screenshot ${src} is more than 2.3 times as long as wide`)
    ratios[form]?.add((png.width / png.height).toFixed(3))
  }
  need(ratios.narrow.size === 1, 'screenshots for phones, all of one shape, are needed')
  need(ratios.wide.size === 1, 'screenshots for computers, all of one shape, are needed')

  // ---------- The service worker ----------
  const scripts = readdirSync(dir).filter((name) => name.endsWith('.js'))
  need(
    scripts.some((name) => ['sw.js', 'service-worker.js', 'ngsw-worker.js'].includes(name)),
    'there is no service worker',
  )
  for (const script of scripts) {
    const code = readFileSync(join(dir, script), 'utf8')
    // icon: '/a.png', and also badge: sent.badge || '/b.png'
    const named = /\b(icon|badge): ?(?:[\w.]+ ?\|\| ?)?['"]\/([\w./-]+\.png)['"]/g
    for (const [, name, src] of code.matchAll(named)) {
      const png = existsSync(join(dir, src)) ? readPng(join(dir, src)) : null
      need(png, `${script} shows ${src}, which is not there`)
      // Android paints everything that is not see-through white.
      need(name !== 'badge' || !png || png.alpha, `${script}: the badge ${src} is a full square`)
    }
  }
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = resolve(process.argv[2] ?? 'dist')
  const problems = problemsOf(dir)
  for (const problem of problems) console.error(`FAIL  ${problem}`)
  if (problems.length === 0) console.log('The app can be installed as intended.')
  process.exit(problems.length === 0 ? 0 : 1)
}
