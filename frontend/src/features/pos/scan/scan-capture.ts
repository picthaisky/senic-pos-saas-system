// A barcode scanner is a keyboard: it types the code into whatever has the focus and presses
// Enter. On a till the focus is often on something else than the scan field, and then the code
// lands in a discount, and its Enter presses the button that adds an item or takes the payment.
//
// So scans are recognised by their speed, wherever the focus is. No person types four
// characters less than 50 ms apart. The keys still reach the field that has the focus while the
// scan is running (nobody can know yet that it is one); at its Enter the field gets back the
// value it had before, and the Enter goes no further.

export interface ScanCaptureOptions {
  /** Fewer characters than this are someone typing. */
  minLength?: number
  /** The longest pause between two keys of a scan, in ms. To be confirmed on real scanners. */
  maxGapMs?: number
}

/**
 * Marks the scan field itself, where the code is supposed to land: it is emptied after a scan
 * instead of getting its old text back.
 */
export const SCAN_FIELD = { 'data-scan-field': '' } as const

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

const isField = (target: EventTarget | null): target is Field =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement

/** Keys a scanner presses on the way to a character; they do not end a scan. */
const MODIFIERS = ['Shift', 'CapsLock', 'NumLock', 'AltGraph']

/** Gives a field a value the way typing does, so that React's onChange hears of it. */
function restore(field: Field, value: string) {
  if (field.value === value) return
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set
  setter?.call(field, value)
  // A select says so with "change", a text field with "input".
  field.dispatchEvent(
    new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
  )
}

/** Listens until the returned function is called. `onScan` gets the code as it was typed. */
export function captureScans(
  onScan: (code: string) => void,
  { minLength = 4, maxGapMs = 50 }: ScanCaptureOptions = {},
): () => void {
  let code = ''
  let lastKeyAt = -Infinity
  /** What the fields that got these keys held before the first one. */
  let before = new Map<Field, string>()

  const reset = () => {
    code = ''
    lastKeyAt = -Infinity
    before = new Map()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (MODIFIERS.includes(event.key)) return
    // The time the key was pressed, not the time a busy page got round to it.
    const quick = event.timeStamp - lastKeyAt <= maxGapMs

    // Tab: some scanners are set up to end with it.
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (quick && code.length >= minLength) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const scanned = code
        const fields = before
        reset()
        for (const [field, value] of fields) {
          restore(field, field.hasAttribute('data-scan-field') ? '' : value)
        }
        onScan(scanned)
      } else {
        reset()
      }
      return
    }

    // A held key repeats as fast as a scanner types.
    const isCharacter = event.key.length === 1 && !event.repeat && !event.isComposing
    // AltGr types characters on some layouts, and reports itself as Ctrl+Alt.
    const isShortcut = event.metaKey || event.ctrlKey !== event.altKey
    if (!isCharacter || isShortcut) {
      reset()
      return
    }

    if (!quick) reset()
    // The listener runs before the character arrives, so this is still the old value.
    const target = event.target
    if (isField(target) && !before.has(target)) before.set(target, target.value)
    code += event.key
    lastKeyAt = event.timeStamp
  }

  // A button is pressed when the space bar comes up again, and a code may contain a space.
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === ' ' && code.length > 1 && !isField(event.target)) event.preventDefault()
  }

  window.addEventListener('keydown', onKeyDown, { capture: true })
  window.addEventListener('keyup', onKeyUp, { capture: true })
  return () => {
    window.removeEventListener('keydown', onKeyDown, { capture: true })
    window.removeEventListener('keyup', onKeyUp, { capture: true })
  }
}
