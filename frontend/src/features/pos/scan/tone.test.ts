import { playScanError, useScanTone } from './tone'

// jsdom has no sound; this counts the tones that would be heard.
let tones = 0
class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    return {
      type: '',
      frequency: { value: 0 },
      connect: (next: unknown) => next,
      start: () => tones++,
      stop: () => {},
    }
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: (next: unknown) => next,
    }
  }
}

beforeEach(() => {
  tones = 0
  localStorage.clear()
  useScanTone.getState().setMuted(false)
})
afterEach(() => vi.unstubAllGlobals())

describe('the warning tone of a scan', () => {
  it('does nothing on a device without sound', () => {
    vi.stubGlobal('AudioContext', undefined)
    expect(() => playScanError()).not.toThrow()
  })

  it('sounds unless it is switched off, which this device remembers', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    playScanError()
    expect(tones).toBe(1)
    useScanTone.getState().setMuted(true)
    playScanError()
    expect(tones).toBe(1)

    vi.resetModules()
    const reloaded = await import('./tone')
    expect(reloaded.useScanTone.getState().muted).toBe(true)
  })
})
