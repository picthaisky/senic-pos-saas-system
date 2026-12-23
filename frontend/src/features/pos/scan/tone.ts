import { create } from 'zustand'

// A short low tone when a scan did not add an item: a cashier who scans quickly looks at the
// goods, not at the screen. It can be switched off, per device.

const STORAGE_KEY = 'senic.pos.scan-tone'

function readMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off'
  } catch {
    return false
  }
}

interface ScanToneState {
  muted: boolean
  setMuted: (muted: boolean) => void
}

export const useScanTone = create<ScanToneState>((set) => ({
  muted: readMuted(),
  setMuted: (muted) => {
    try {
      localStorage.setItem(STORAGE_KEY, muted ? 'off' : 'on')
    } catch {
      // Blocked storage: the choice still holds until the page is reloaded.
    }
    set({ muted })
  },
}))

let audio: AudioContext | null = null

/** Never throws and never waits: a device without sound still shows the notice. */
export function playScanError() {
  if (useScanTone.getState().muted || typeof AudioContext === 'undefined') return
  try {
    audio ??= new AudioContext()
    // A browser starts the sound switched off until someone has used the page; a scan counts.
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    const now = audio.currentTime
    tone.type = 'square'
    tone.frequency.value = 220
    volume.gain.setValueAtTime(0.15, now)
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.25)
    tone.connect(volume).connect(audio.destination)
    tone.start(now)
    tone.stop(now + 0.25)
  } catch {
    // No sound output on this device.
  }
}
