import { captureScans, SCAN_FIELD } from './scan-capture'

const onScan = vi.fn()
let stop = () => {}
let now = 1_000

/** One key, `gap` ms after the last. Characters land in the field like in a browser. */
function press(target: Element, key: string, gap: number, init: KeyboardEventInit = {}) {
  now += gap
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  Object.defineProperty(event, 'timeStamp', { value: now })
  const goesOn = target.dispatchEvent(event)
  if (goesOn && key.length === 1 && target instanceof HTMLInputElement) {
    target.value += key
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return goesOn
}

function type(target: Element, text: string, gap: number, end: string | null = 'Enter') {
  // A pause first: whatever came before is over.
  ;[...text].forEach((key, index) => press(target, key, index === 0 ? 500 : gap))
  return end ? press(target, end, gap) : true
}

function field(attributes: Record<string, string> = {}, value = '') {
  const input = document.createElement('input')
  for (const [name, text] of Object.entries(attributes)) input.setAttribute(name, text)
  input.value = value
  document.body.append(input)
  return input
}

beforeEach(() => {
  onScan.mockClear()
  stop = captureScans(onScan)
})
afterEach(() => {
  stop()
  document.body.replaceChildren()
})

describe('catching scans', () => {
  it('takes a scan with nothing in focus, and one that ends with Tab', () => {
    type(document.body, '8850000000001', 8)
    type(document.body, 'W-600', 8, 'Tab')
    expect(onScan.mock.calls).toEqual([['8850000000001'], ['W-600']])
  })

  it('gives a field its old value back and tells the screen', () => {
    const discount = field({ inputmode: 'decimal' }, '5')
    const heard: string[] = []
    discount.addEventListener('input', () => heard.push(discount.value))

    const enterGoesOn = type(discount, '8850000000003', 8)

    expect(onScan).toHaveBeenCalledExactlyOnceWith('8850000000003')
    expect(discount.value).toBe('5')
    expect(heard.at(-1)).toBe('5')
    expect(enterGoesOn).toBe(false)
  })

  it('empties the scan field itself', () => {
    const scan = field(SCAN_FIELD, '999')
    type(scan, '8850000000001', 8)
    expect(scan.value).toBe('')
    expect(onScan).toHaveBeenCalledExactlyOnceWith('8850000000001')
  })

  it('gives a list back its choice, which typing letters would change', () => {
    const select = document.createElement('select')
    select.innerHTML = '<option value="a">A</option><option value="8">8</option>'
    document.body.append(select)
    const changed = vi.fn()
    select.addEventListener('change', changed)

    ;[...'8850'].forEach((key, index) => {
      press(select, key, index === 0 ? 500 : 8)
      select.value = '8'
    })
    press(select, 'Enter', 8)

    expect(select.value).toBe('a')
    expect(changed).toHaveBeenCalledOnce()
  })

  it('keeps the Enter of a scan from the button that has the focus', () => {
    const button = document.createElement('button')
    document.body.append(button)
    const heard = vi.fn()
    button.addEventListener('keydown', heard)

    expect(type(button, '8850000000002', 8)).toBe(false)

    expect(heard.mock.calls.some(([event]) => (event as KeyboardEvent).key === 'Enter')).toBe(false)
  })

  it('does not take what a person does for a scan', () => {
    const input = field()
    expect(type(input, '8850000000001', 120)).toBe(true) // typed by hand
    expect(input.value).toBe('8850000000001')
    expect(type(input, '125', 8)).toBe(true) // too short
    press(input, 'Enter', 500) // Enter alone
    // A key held down repeats every 30 ms or so.
    for (let n = 0; n < 6; n++) press(input, '1', 30, { repeat: n > 0 })
    press(input, 'Enter', 30)
    // Shortcuts.
    for (const key of 'vvvv') press(input, key, 8, { ctrlKey: true })
    press(input, 'Enter', 8)
    expect(onScan).not.toHaveBeenCalled()
  })

  it('takes only the scan when someone was typing before it', () => {
    const input = field()
    press(input, '1', 500)
    press(input, '2', 200)
    type(input, '8850000000001', 8)
    expect(onScan).toHaveBeenCalledExactlyOnceWith('8850000000001')
    expect(input.value).toBe('12')
  })

  it('accepts capitals, for which a scanner presses Shift', () => {
    press(document.body, 'Shift', 500)
    press(document.body, 'A', 8)
    press(document.body, 'b', 8)
    press(document.body, 'Shift', 8)
    press(document.body, 'C', 8)
    press(document.body, '1', 8)
    press(document.body, 'Enter', 8)
    expect(onScan).toHaveBeenCalledExactlyOnceWith('AbC1')
  })
})
