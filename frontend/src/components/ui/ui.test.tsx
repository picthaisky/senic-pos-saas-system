import { fireEvent, render, screen } from '@testing-library/react'
import { Star, Wallet } from 'lucide-react'
import i18n from '@/i18n'
import { Badge, Button, Chip, ChipGroup, ConfirmDialog, DateField, EmptyState } from '.'
import { Input, KpiCard, Select } from '.'

// Sizes and colours are looked at in a browser: jsdom applies no style sheet. These tests are
// about what a screen reader and a keyboard get, and about the promises other code relies on.

describe('Badge', () => {
  it('has an icon beside the words, so that the colour is not the only sign', () => {
    const { container } = render(<Badge tone="danger">ยกเลิกแล้ว</Badge>)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(container).toHaveTextContent(/^ยกเลิกแล้ว$/)
  })

  it('takes another icon, or none for a plain label', () => {
    const { container, rerender } = render(<Badge icon={Star}>VIP</Badge>)
    expect(container.querySelector('.lucide-star')).toBeInTheDocument()
    rerender(<Badge icon={null}>เครื่องดื่ม</Badge>)
    expect(container.querySelector('svg')).not.toBeInTheDocument()
  })
})

describe('Button', () => {
  it('cannot be pressed again while it is loading', () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        บันทึก
      </Button>,
    )
    const button = screen.getByRole('button', { name: /บันทึก/ })
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('Input and Select', () => {
  it('keep their name when the label is hidden, and tie the error to the field', () => {
    render(
      <>
        <Input label="ค้นหา" labelHidden leading={<Star />} error="กรุณากรอกข้อมูล" />
        <Select label="หมวดหมู่" labelHidden compact>
          <option>ทั้งหมด</option>
        </Select>
      </>,
    )
    const input = screen.getByRole('textbox', { name: 'ค้นหา' })
    expect(input).toBeInvalid()
    expect(input).toHaveAccessibleDescription('กรุณากรอกข้อมูล')
    expect(screen.getByRole('combobox', { name: 'หมวดหมู่' })).toBeInTheDocument()
  })
})

describe('Chip', () => {
  it('says which choice is in use', () => {
    const onClick = vi.fn()
    render(
      <ChipGroup label="หมวดหมู่สินค้า" scroll>
        <Chip pressed>ทั้งหมด</Chip>
        <Chip pressed={false} onClick={onClick}>
          เครื่องดื่ม
        </Chip>
      </ChipGroup>,
    )
    expect(screen.getByRole('group', { name: 'หมวดหมู่สินค้า' })).toBeInTheDocument()
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent('ทั้งหมด')
    fireEvent.click(screen.getByRole('button', { name: 'เครื่องดื่ม', pressed: false }))
    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('KpiCard', () => {
  it('keeps the name and the figure alone in the innermost box', () => {
    const { container } = render(
      <KpiCard label="จำนวนบิล" value="42" icon={Wallet} note="เมื่อวานทั้งวัน 57" />,
    )
    // As e2e/app.spec.ts reads it: the last div that starts with the name, without its letters.
    const last = [...container.querySelectorAll('div')]
      .filter((div) => div.textContent?.startsWith('จำนวนบิล'))
      .at(-1)
    expect(last?.textContent?.replace(/\D/g, '')).toBe('42')
    expect(screen.getByText('เมื่อวานทั้งวัน 57')).toBeInTheDocument()
  })
})

describe('EmptyState', () => {
  it('offers the next step and hides the picture from screen readers', () => {
    render(
      <EmptyState
        title="ยังไม่มีลูกค้า"
        illustration={<img alt="กล่องเปล่า" />}
        action={<Button>เพิ่มลูกค้า</Button>}
      />,
    )
    expect(screen.getByText('ยังไม่มีลูกค้า')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'เพิ่มลูกค้า' })).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })
})

describe('DateField', () => {
  afterEach(() => i18n.changeLanguage('th'))

  it('writes the chosen day the way the app writes dates', async () => {
    await i18n.changeLanguage('en')
    const { unmount } = render(<DateField label="From" value="2026-12-16" onChange={() => {}} />)
    expect(screen.getByLabelText('From')).toHaveAccessibleDescription('Dec 16, 2026')
    unmount()

    await i18n.changeLanguage('th')
    render(<DateField label="ตั้งแต่" value="2026-12-16" onChange={() => {}} />)
    expect(screen.getByLabelText('ตั้งแต่')).toHaveValue('2026-12-16')
    expect(screen.getByLabelText('ตั้งแต่')).toHaveAccessibleDescription('16 ธ.ค. 2569')
  })

  it('shows its hint while no day is chosen', () => {
    render(<DateField label="ตั้งแต่" value="" hint="ไม่บังคับ" onChange={() => {}} />)
    expect(screen.getByLabelText('ตั้งแต่')).toHaveAccessibleDescription('ไม่บังคับ')
  })
})

describe('ConfirmDialog', () => {
  it('puts the focus on the button that changes nothing, under its own name', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        open
        title="ยกเลิกบิล"
        confirmLabel="ยกเลิกบิล"
        cancelLabel="เก็บบิลไว้"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        ต้องการยกเลิกบิลนี้ใช่หรือไม่
      </ConfirmDialog>,
    )
    const keep = screen.getByRole('button', { name: 'เก็บบิลไว้' })
    expect(keep).toHaveFocus()
    fireEvent.click(keep)
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
