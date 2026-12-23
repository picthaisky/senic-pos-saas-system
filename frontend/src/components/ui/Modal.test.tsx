import { fireEvent, render, screen } from '@testing-library/react'
import i18n from '@/i18n'
import { Modal } from './Modal'

const t = i18n.t.bind(i18n)

function open(props: Partial<Parameters<typeof Modal>[0]> = {}) {
  const onClose = vi.fn()
  render(
    <Modal open title="เพิ่มลูกค้า" onClose={onClose} footer={<button>บันทึก</button>} {...props}>
      <form>
        <input aria-label="ชื่อ" />
      </form>
      <input aria-label="ค้นหา" />
    </Modal>,
  )
  const dialog = screen.getByRole('dialog', { name: 'เพิ่มลูกค้า' })
  return { onClose, dialog }
}
const typeName = () => fireEvent.change(screen.getByLabelText('ชื่อ'), { target: { value: 'สมหญิง' } })
const close = () => fireEvent.click(screen.getByRole('button', { name: t('common.close') }))

describe('Modal', () => {
  it('closes at once with Esc, the X and a click outside while nothing was typed', () => {
    const { onClose, dialog } = open()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    close()
    fireEvent.click(dialog)
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['Esc', (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: 'Escape' })],
    ['the X', close],
    ['a click outside', (dialog: HTMLElement) => fireEvent.click(dialog)],
    ['the back gesture', (dialog: HTMLElement) => fireEvent(dialog, new Event('cancel'))],
  ])('asks before %s throws away what was typed', (_name, leave) => {
    const { onClose, dialog } = open()
    typeName()

    leave(dialog)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(t('modal.discardQuestion'))

    const keep = screen.getByRole('button', { name: t('modal.keepEditing') })
    expect(keep).toHaveFocus()
    fireEvent.click(keep)
    expect(screen.getByLabelText('ชื่อ')).toHaveValue('สมหญิง')
    expect(screen.getByRole('button', { name: 'บันทึก' })).toBeInTheDocument()

    leave(dialog)
    fireEvent.click(screen.getByRole('button', { name: t('modal.discard') }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('takes a second Esc as "keep editing", never as "discard"', () => {
    const { onClose, dialog } = open()
    typeName()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does not ask about a field outside a form, such as a search box', () => {
    const { onClose } = open()
    fireEvent.change(screen.getByLabelText('ค้นหา'), { target: { value: 'น้ำ' } })
    close()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each([
    [true, 0],
    [false, 1],
  ])('lets the caller decide with dirty=%s', (dirty, closed) => {
    const { onClose } = open({ dirty })
    typeName()
    close()
    expect(onClose).toHaveBeenCalledTimes(closed)
  })

  it('cannot be left while it is locked', () => {
    const { onClose, dialog } = open({ locked: true })
    expect(screen.queryByRole('button', { name: t('common.close') })).not.toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.click(dialog)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('stays open when the mouse was pressed inside and let go outside', () => {
    const { onClose, dialog } = open()
    fireEvent.mouseDown(screen.getByLabelText('ชื่อ'))
    fireEvent.click(dialog)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves the dialog behind alone when one opened from it closes', () => {
    const outer = vi.fn()
    const inner = vi.fn()
    render(
      <Modal open title="บิล" onClose={outer}>
        <Modal open title="ยืนยัน" onClose={inner}>
          …
        </Modal>
      </Modal>,
    )
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'ยืนยัน' }), { key: 'Escape' })
    expect(inner).toHaveBeenCalledOnce()
    expect(outer).not.toHaveBeenCalled()
  })

  it('starts clean when it is opened again', () => {
    const onClose = vi.fn()
    const modal = (isOpen: boolean) => (
      <Modal open={isOpen} title="เพิ่มลูกค้า" onClose={onClose}>
        <form>
          <input aria-label="ชื่อ" />
        </form>
      </Modal>
    )
    const { rerender } = render(modal(true))
    typeName()
    rerender(modal(false))
    expect(onClose).not.toHaveBeenCalled() // the owner closed it and knows
    rerender(modal(true))
    close()
    expect(onClose).toHaveBeenCalledOnce()
  })
})
