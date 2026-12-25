import en from './locales/en.json'
import th from './locales/th.json'
import install from './locales/th-install.json'
import office from './locales/th-office.json'

// A text missing in English shows in Thai without any error (fallbackLng in ./index.ts), and one
// missing in Thai shows its key, so nobody notices either until a shop does.

/** "group.key" -> text. English has two forms where Thai has one: `_one` and `_other`. */
function texts(tree: object, prefix = ''): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix + name.replace(/_(one|other)$/, '')
    if (typeof value === 'string') found.set(key, [...(found.get(key) ?? []), value])
    else for (const [inner, list] of texts(value, `${key}.`)) found.set(inner, list)
  }
  return found
}

const placeholders = (text: string) =>
  [...new Set([...text.matchAll(/{{\s*([\w.]+)[^}]*}}/g)].map((match) => match[1]))].sort()

const thai = texts({ ...th, ...office, ...install })
const english = texts(en)

describe('the Thai and English texts', () => {
  it('have the same keys', () => {
    expect([...thai.keys()].filter((key) => !english.has(key))).toEqual([])
    expect([...english.keys()].filter((key) => !thai.has(key))).toEqual([])
  })

  it('are each in one of the three Thai files', () => {
    const groups = [th, office, install].flatMap((file) => Object.keys(file))
    expect(groups.filter((group, index) => groups.indexOf(group) !== index)).toEqual([])
  })

  it('are never empty', () => {
    const empty = [...thai, ...english].filter(([, list]) => list.some((text) => !text.trim()))
    expect(empty.map(([key]) => key)).toEqual([])
  })

  it('use the same placeholders', () => {
    const different = [...thai]
      .filter(([key, list]) => {
        // The form for one may write the number as a word, so only the general form counts.
        const other = english.get(key)?.at(-1)
        return other && String(placeholders(list.at(-1)!)) !== String(placeholders(other))
      })
      .map(([key]) => key)
    expect(different).toEqual([])
  })
})
