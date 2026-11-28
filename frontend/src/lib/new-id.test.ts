import { newId } from './new-id'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('newId', () => {
  it('makes a UUID', () => {
    expect(newId()).toMatch(UUID_V4)
  })

  it('still makes one where the browser has no crypto.randomUUID (a page opened over http)', () => {
    const original = crypto.randomUUID
    // What a browser offers outside HTTPS and localhost: getRandomValues, but not randomUUID.
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
    try {
      const ids = new Set(Array.from({ length: 200 }, () => newId()))
      expect(ids.size).toBe(200)
      for (const id of ids) expect(id).toMatch(UUID_V4)
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true })
    }
  })
})
