// Fails when a colour of the design tokens cannot be read well enough, in the light or the dark
// theme. Part of `npm run lint`, so every pull request and every release runs it.
//
// Reads src/styles/tokens.css. The minimum is WCAG AA: 4.5:1 for text, 3:1 for what only has to
// be seen (the outline of a control, a focus ring, a chart bar). It also refuses names that would
// silently have no colour at all: the old --app-* ones, and a --sa-* that tokens.css lacks.
//
//   node scripts/token-contrast.mjs            check
//   node scripts/token-contrast.mjs --report   also print every ratio

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const TEXT = 4.5
const SEEN = 3

const SURFACES = ['color-canvas', 'color-surface', 'color-surface-subtle', 'color-surface-hover']
const STATUSES = ['neutral', 'success', 'warning', 'danger']

/** [text or line, what it is on, minimum]. `name@0.15` is that colour at 15% over the surface. */
const PAIRS = [
  ...SURFACES.flatMap((surface) => [
    ['color-text', surface, TEXT],
    ['color-text-muted', surface, TEXT],
    ['color-primary', surface, TEXT],
    ['color-primary-strong', surface, TEXT],
    ['status-danger-text', surface, TEXT],
    ['color-border-strong', surface, SEEN],
    ['color-focus', surface, SEEN],
  ]),
  ['color-on-primary', 'color-primary', TEXT],
  ['color-on-primary', 'color-primary-strong', TEXT],
  ['color-on-danger-solid', 'color-danger-solid', TEXT],
  ['color-on-danger-solid', 'color-danger-solid-hover', TEXT],
  ['color-danger-solid', 'color-surface', SEEN],
  ['color-text', 'color-primary-soft', TEXT],
  ['color-text-muted', 'color-primary-soft', TEXT],
  ['color-primary', 'color-primary-soft', TEXT],
  ['color-primary-strong', 'color-primary-soft', TEXT],
  ['color-focus', 'color-primary-soft', SEEN],
  ...STATUSES.flatMap((status) => [
    [`status-${status}-text`, `status-${status}-bg`, TEXT],
    [`status-${status}-text`, 'color-surface', TEXT],
    [`status-${status}-text`, 'color-canvas', TEXT],
    // A banner has ordinary text on the colour of its status.
    ['color-text', `status-${status}-bg`, TEXT],
    ['color-text-muted', `status-${status}-bg`, TEXT],
  ]),
  // Tints made with Tailwind's `/10` and `/15`, still used on some pages.
  ['color-primary', 'color-primary@0.1', TEXT],
  ['status-success-text', 'status-success-text@0.15', TEXT],
  ['status-warning-text', 'status-warning-text@0.15', TEXT],
  ['status-danger-text', 'status-danger-text@0.1', TEXT],
  ['color-text-muted', 'status-warning-text@0.15', TEXT],
  // The menu rail and its pill for the current page.
  ['sidebar-text', 'sidebar-bg', TEXT],
  ['sidebar-muted', 'sidebar-bg', TEXT],
  ['sidebar-section', 'sidebar-bg', TEXT],
  ['sidebar-accent', 'sidebar-bg', TEXT],
  ['sidebar-on-accent', 'sidebar-accent', TEXT],
  ['sidebar-on-active', 'sidebar-active-bg', TEXT],
  ['sidebar-active-bg', 'sidebar-bg', SEEN],
  ['sidebar-focus', 'sidebar-bg', SEEN],
  ['sidebar-focus', 'sidebar-active-bg', SEEN],
  // The one series of today's charts. viz-4 and viz-5 are under 3:1 on white, as tokens.css says.
  ['viz-1', 'color-surface', SEEN],
]

const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The `--sa-*` values in the block that starts with `selector {`. */
function block(css, selector) {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`No block "${selector} {" in the token file.`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  return Object.fromEntries(
    [...body.matchAll(/--sa-([\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
  )
}

export function readThemes(css) {
  const plain = withoutComments(css)
  const light = block(plain, ':root')
  return { light, dark: { ...light, ...block(plain, "[data-theme='dark']") } }
}

function colour(theme, name) {
  const [token, alpha] = name.split('@')
  const hex = theme[token]
  if (!/^#[0-9a-f]{6}$/i.test(hex ?? ''))
    throw new Error(`--sa-${token} must be a colour like #1a2b3c; it is ${hex ?? 'missing'}.`)
  const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
  if (!alpha) return rgb
  const under = colour(theme, 'color-surface')
  return rgb.map((value, i) => value * alpha + under[i] * (1 - alpha))
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

/** Every pair in both themes, with its ratio. */
export function checkContrast(css) {
  return Object.entries(readThemes(css)).flatMap(([theme, tokens]) =>
    PAIRS.map(([front, back, minimum]) => {
      const ratio = contrast(colour(tokens, front), colour(tokens, back))
      return { theme, front, back, minimum, ratio, ok: ratio >= minimum }
    }),
  )
}

/** Names of colours that do not exist, in one source file. */
export function unknownNames(source, defined) {
  const old = [...source.matchAll(/--app-[\w-]+/g)].map((match) => match[0])
  const missing = [...source.matchAll(/--sa-([\w-]+)/g)]
    .filter((match) => !defined.has(match[1]))
    .map((match) => match[0])
  return [...new Set([...old, ...missing])]
}

function main() {
  const root = join(import.meta.dirname, '..')
  const css = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8')
  const results = checkContrast(css)
  // Rounded down: 4.499 must not be printed as a passing 4.50.
  const line = ({ theme, front, back, minimum, ratio }) =>
    `${(Math.floor(ratio * 100) / 100).toFixed(2)} (at least ${minimum})  ${theme}: --sa-${front} on --sa-${back}`

  if (process.argv.includes('--report'))
    for (const result of results) console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${line(result)}`)

  const problems = results.filter((result) => !result.ok).map(line)
  const defined = new Set(Object.keys(readThemes(css).light))
  for (const file of readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.(css|tsx?)$/.test(file.name)) continue
    const path = join(file.parentPath, file.name)
    for (const name of unknownNames(readFileSync(path, 'utf8'), defined))
      problems.push(
        `${relative(root, path)} uses ${name}, which src/styles/tokens.css does not have.`,
      )
  }

  if (problems.length) {
    console.error(
      'Colours that cannot be read well enough, or do not exist:\n- ' + problems.join('\n- '),
    )
    process.exit(1)
  }
  const lowest = results.reduce((a, b) => (a.ratio / a.minimum < b.ratio / b.minimum ? a : b))
  console.log(`Contrast: ${results.length} pairs pass. Closest to its limit: ${line(lowest)}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
