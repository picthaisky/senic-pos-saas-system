import { act, fireEvent, render, screen } from '@testing-library/react'
import i18n from '@/i18n'
import { toast, useToastStore } from '@/stores/toast'
import { Toaster } from './Toaster'

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const raise = (kind: 'success' | 'error' | 'info', message: string) =>
  act(() => toast[kind](message))

beforeEach(() => {
  vi.useFakeTimers()
  useToastStore.setState({ toasts: [] })
  render(<Toaster />)
})
afterEach(() => vi.useRealTimers())

describe('Toaster', () => {
  it('closes good news after four seconds and keeps an error until it is closed', () => {
    raise('success', 'บันทึกแล้ว')
    raise('error', 'บันทึกไม่สำเร็จ')
    wait(4100)
    expect(screen.queryByText('บันทึกแล้ว')).not.toBeInTheDocument()
    wait(60_000)
    expect(screen.getByRole('alert')).toHaveTextContent('บันทึกไม่สำเร็จ')

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.close') }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the same message once, however often it is raised', () => {
    raise('error', 'ออฟไลน์')
    wait(10_000)
    raise('error', 'ออฟไลน์')
    raise('error', 'ออฟไลน์')
    expect(screen.getAllByText('ออฟไลน์')).toHaveLength(1)
  })

  it('waits while someone reads it', () => {
    raise('info', 'ข้าวสารใกล้หมด')
    const item = screen.getByRole('status')
    fireEvent.mouseEnter(item)
    wait(20_000)
    expect(item).toBeInTheDocument()
    fireEvent.mouseLeave(item)
    wait(4100)
    expect(item).not.toBeInTheDocument()
  })

  it('shows five at most and drops notices before errors', () => {
    raise('error', 'ผิดพลาด')
    for (const n of [1, 2, 3, 4, 5]) raise('info', `แจ้ง ${n}`)
    expect(screen.getAllByRole('status')).toHaveLength(4)
    expect(screen.getByText('ผิดพลาด')).toBeInTheDocument()
    expect(screen.queryByText('แจ้ง 1')).not.toBeInTheDocument()
  })
})
