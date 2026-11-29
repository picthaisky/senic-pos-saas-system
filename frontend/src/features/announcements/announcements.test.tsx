import { onlineManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from '@/i18n'
import { api } from '@/lib/api'
import { mockAnnouncements } from '@/mocks/mock-data'
import { renderApp } from '@/test/render-app'
import type { Announcement } from './api'
import { readDismissed, rememberDismissed, storageKeyFor } from './dismissals'

// Against the in-memory mock API, whose announcements the tests replace. The signed-in test
// user is "u1" (see renderApp).

const t = i18n.t.bind(i18n)

function announcement(overrides: Partial<Announcement> = {}): Announcement {
  return {
    id: 'a1',
    version: 1,
    title: 'ปิดปรับปรุงระบบคืนนี้',
    message: 'ระบบจะปิดตั้งแต่ 01:00\nถึง 02:00',
    severity: 'Warning',
    startsAt: '2025-01-01T00:00:00Z',
    endsAt: null,
    ...overrides,
  }
}

const findBanner = () => screen.findByRole('region', { name: t('announcements.label') })
const dismissButton = (title: string) =>
  screen.getByRole('button', { name: t('announcements.dismiss', { title }) })
/** `ms` from now, as the API writes times. */
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()

/** The mock API refuses every request while navigator.onLine is false, as an unreachable server would. */
function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
}

afterEach(() => {
  // Unmounted while the timers are still fake, so none of the app's is left behind.
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  // Unmounted, React Query no longer hears the 'online' event: back online by hand.
  onlineManager.setOnline(true)
  mockAnnouncements.current = []
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i)
    if (key?.startsWith('senic.announcements.')) localStorage.removeItem(key)
  }
})

describe('announcement banner', () => {
  it('is not there while the platform announces nothing', async () => {
    renderApp('/inventory')

    expect(await screen.findByRole('heading', { name: t('nav.inventory') })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: t('announcements.label') })).not.toBeInTheDocument()
  })

  it('shows title and message as plain text, keeping line breaks, to every role', async () => {
    const title = '<i>ด่วน</i> & <a href="https://evil.example">คลิก</a>'
    const message = 'บรรทัดแรก\n<img src="x" onerror="alert(1)">\n<b>ไม่ใช่ตัวหนา</b>'
    mockAnnouncements.current = [announcement({ title, message })]
    renderApp('/pos', 'Cashier')

    const banner = await findBanner()
    expect(within(banner).getByText(title)).toBeInTheDocument()
    const body = within(banner).getByText(
      (_, element) => element?.tagName === 'P' && element.textContent === message,
    )
    expect(body).toHaveClass('whitespace-pre-line')
    // Nothing of it became an element.
    expect(banner.querySelector('i, a, img, b, script')).toBeNull()
    expect(within(banner).getByRole('article')).toHaveAttribute('data-severity', 'Warning')
  })

  it('shows a severity it does not know like information', async () => {
    mockAnnouncements.current = [
      announcement({ severity: 'FromTheFuture' as Announcement['severity'] }),
    ]
    renderApp('/inventory', 'Viewer')

    const banner = await findBanner()
    expect(within(banner).getByRole('article')).toHaveAttribute('data-severity', 'Info')
  })

  it('shows only what is running now, even from a list fetched before', async () => {
    // As if the list were kept from a fetch made while all three were running or about to.
    mockAnnouncements.current = [
      announcement({ id: 'ended', title: 'จบไปแล้ว', endsAt: inMs(-1) }),
      announcement({ id: 'later', title: 'ยังไม่เริ่ม', startsAt: inMs(60 * 60_000) }),
      announcement({ id: 'now', title: 'กำลังแสดง', endsAt: inMs(60 * 60_000) }),
    ]
    renderApp('/inventory')

    const banner = await findBanner()
    expect(within(banner).getByText('กำลังแสดง')).toBeInTheDocument()
    expect(within(banner).queryByText('จบไปแล้ว')).not.toBeInTheDocument()
    expect(within(banner).queryByText('ยังไม่เริ่ม')).not.toBeInTheDocument()
  })

  it('takes one away when it ends and shows one when it starts, without a fetch', async () => {
    // Fake timers that still run, so the app and the mock API work as usual.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // The mock never filters by time: had a fetch been made, it would answer all of them again.
    mockAnnouncements.current = [
      announcement({ id: 'ending', title: 'ปิดปรับปรุง 01:00-02:00', endsAt: inMs(20_000) }),
      announcement({ id: 'starting', title: 'เริ่มทีหลัง', startsAt: inMs(10_000) }),
    ]
    const get = vi.spyOn(api, 'get')
    const fetches = () => get.mock.calls.filter(([url]) => url === '/announcements').length
    renderApp('/pos', 'Cashier')

    const banner = await findBanner()
    expect(within(banner).getByText('ปิดปรับปรุง 01:00-02:00')).toBeInTheDocument()
    expect(within(banner).queryByText('เริ่มทีหลัง')).not.toBeInTheDocument()
    const fetchedSoFar = fetches()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(within(banner).getByText('เริ่มทีหลัง')).toBeInTheDocument()
    expect(within(banner).getByText('ปิดปรับปรุง 01:00-02:00')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(within(banner).queryByText('ปิดปรับปรุง 01:00-02:00')).not.toBeInTheDocument()
    expect(within(banner).getByText('เริ่มทีหลัง')).toBeInTheDocument()
    expect(fetches()).toBe(fetchedSoFar)
  })

  it('goes when the last one ends while the till is offline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockAnnouncements.current = [announcement({ endsAt: inMs(10_000) })]
    renderApp('/pos', 'Cashier')
    await findBanner()

    // Offline, fetches wait or fail, and React Query keeps the list it has.
    goOffline()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })

    expect(screen.queryByRole('region', { name: t('announcements.label') })).not.toBeInTheDocument()
  })

  it('remembers a closed announcement by its version, so an edit shows it again', async () => {
    const second = announcement({ id: 'a2', title: 'ประกาศที่สอง', severity: 'Info' })
    mockAnnouncements.current = [announcement(), second]
    renderApp('/inventory')

    const banner = await findBanner()
    fireEvent.click(dismissButton('ปิดปรับปรุงระบบคืนนี้'))
    expect(within(banner).queryByText('ปิดปรับปรุงระบบคืนนี้')).not.toBeInTheDocument()
    expect(within(banner).getByText('ประกาศที่สอง')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(storageKeyFor('u1'))!)).toEqual(['a1@1'])

    // After a reload it stays closed.
    cleanup()
    renderApp('/inventory')
    expect(await screen.findByText('ประกาศที่สอง')).toBeInTheDocument()
    expect(screen.queryByText('ปิดปรับปรุงระบบคืนนี้')).not.toBeInTheDocument()

    // The platform edits it: a new version, shown again.
    cleanup()
    mockAnnouncements.current = [announcement({ version: 2, title: 'เลื่อนเป็นคืนพรุ่งนี้' }), second]
    renderApp('/inventory')
    expect(await screen.findByText('เลื่อนเป็นคืนพรุ่งนี้')).toBeInTheDocument()

    // With every one closed, the banner goes.
    fireEvent.click(dismissButton('เลื่อนเป็นคืนพรุ่งนี้'))
    fireEvent.click(dismissButton('ประกาศที่สอง'))
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: t('announcements.label') }),
      ).not.toBeInTheDocument(),
    )
  })

  it('still closes one when the browser does not let the page store anything', async () => {
    mockAnnouncements.current = [announcement()]
    renderApp('/inventory')
    await findBanner()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    fireEvent.click(dismissButton('ปิดปรับปรุงระบบคืนนี้'))

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: t('announcements.label') }),
      ).not.toBeInTheDocument(),
    )
  })
})

describe('dismissals', () => {
  it('are kept per user, by id and version', () => {
    const first = announcement()

    rememberDismissed('u1', first, [first])

    expect([...readDismissed('u1')]).toEqual(['a1@1'])
    expect(readDismissed('u2').size).toBe(0)
  })

  it('drop announcements that are no longer shown', () => {
    const first = announcement()
    const later = announcement({ id: 'b1' })
    rememberDismissed('u1', first, [first])

    rememberDismissed('u1', later, [later])

    expect([...readDismissed('u1')]).toEqual(['b1@1'])
  })

  it('read as none when what is stored is not theirs', () => {
    localStorage.setItem(storageKeyFor('u1'), 'not json')
    expect(readDismissed('u1').size).toBe(0)

    localStorage.setItem(storageKeyFor('u1'), JSON.stringify({ a1: true }))
    expect(readDismissed('u1').size).toBe(0)
  })
})
