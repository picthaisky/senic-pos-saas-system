import { readFileSync } from 'node:fs'
import { checkContrast, contrast, unknownNames } from './token-contrast.mjs'

const css = readFileSync('src/styles/tokens.css', 'utf8')
const failing = (text) => checkContrast(text).filter((result) => !result.ok)

describe('the contrast check', () => {
  it('knows the two ends of the scale', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21)
    expect(contrast([9, 9, 9], [9, 9, 9])).toBe(1)
  })

  it('passes the tokens of the app', () => {
    expect(failing(css)).toEqual([])
  })

  it('fails on a pair that is too pale, in the theme it is in', () => {
    const pale = css.replace('--sa-color-text-muted: #5c5650', '--sa-color-text-muted: #a8a29a')
    expect(pale).not.toBe(css)
    expect(failing(pale)).toContainEqual(
      expect.objectContaining({ theme: 'light', front: 'color-text-muted', back: 'color-surface' }),
    )
    expect(failing(pale).some((result) => result.theme === 'dark')).toBe(false)
  })

  it('fails when a colour is missing', () => {
    expect(() => checkContrast(css.replaceAll('--sa-color-focus:', '--sa-color-gone:'))).toThrow(
      /--sa-color-focus/,
    )
  })

  it('finds names that have no colour', () => {
    const defined = new Set(['color-text'])
    const source = 'var(--sa-color-text) var(--sa-color-txt) var(--app-fg)'
    expect(unknownNames(source, defined)).toEqual(['--app-fg', '--sa-color-txt'])
  })
})
