import { act, renderHook } from '@testing-library/react'
import { signIn } from '@/test/render-app'
import type { QueuedOrder } from './db'
import { useOrderQueue } from './queue'
import { sendWaitingSales } from './report'
import { FIRST_PAUSE_MS, pauseAfter, useOfflineSync } from './useOfflineSync'

vi.mock('./report', () => ({ sendWaitingSales: vi.fn() }))
vi.mock('./queue', async (original) => ({
  ...(await original<typeof import('./queue')>()),
  loadQueue: vi.fn(async () => {}),
}))

const attempts = vi.mocked(sendWaitingSales)
const waiting = {
  clientOrderId: 'a',
  status: 'pending',
  createdAt: new Date().toISOString(),
} as QueuedOrder

beforeEach(() => {
  vi.useFakeTimers()
  attempts.mockReset().mockResolvedValue({ sent: 0, failed: 0 })
  signIn('Cashier')
  useOrderQueue.setState({ orders: [waiting] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  useOrderQueue.setState({ orders: [] })
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Renders and forgets the attempt made at once on start. */
async function start() {
  renderHook(() => useOfflineSync())
  await pass(0)
  expect(attempts).toHaveBeenCalledTimes(1)
  attempts.mockClear()
}

describe('sending waiting sales again', () => {
  it('waits longer after each attempt that got nothing through, up to 15 minutes', async () => {
    expect([0, 1, 2, 3, 4, 50].map((n) => pauseAfter(n) / 60_000)).toEqual([1, 2, 4, 8, 15, 15])
    await start()
    for (const [number, minutes] of [1, 2, 4, 8, 15, 15].entries()) {
      await pass(minutes * 60_000 - 1)
      expect(attempts).toHaveBeenCalledTimes(number)
      await pass(1)
      expect(attempts).toHaveBeenCalledTimes(number + 1)
    }
  })

  it('is back to one minute once a sale got through', async () => {
    await start()
    await pass(FIRST_PAUSE_MS)
    attempts.mockResolvedValueOnce({ sent: 1, failed: 0 })
    await pass(2 * FIRST_PAUSE_MS)
    expect(attempts).toHaveBeenCalledTimes(2)
    await pass(FIRST_PAUSE_MS)
    expect(attempts).toHaveBeenCalledTimes(3)
  })

  it('tries at once when the page is looked at again', async () => {
    await start()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await pass(0)
    expect(attempts).not.toHaveBeenCalled()
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await pass(0)
    expect(attempts).toHaveBeenCalledTimes(1)
  })

  it('stops when nothing is waiting any more', async () => {
    await start()
    act(() => useOrderQueue.setState({ orders: [{ ...waiting, status: 'failed' }] }))
    await pass(60 * 60_000)
    expect(attempts).not.toHaveBeenCalled()
  })
})
