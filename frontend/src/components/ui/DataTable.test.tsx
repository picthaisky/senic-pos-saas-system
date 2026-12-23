import { fireEvent, render, screen, within } from '@testing-library/react'
import { type Column, DataTable, type SortState } from './DataTable'

interface Row {
  id: string
  name: string
  price: number
}
const rows: Row[] = [
  { id: 'a', name: 'น้ำดื่ม', price: 10 },
  { id: 'b', name: 'ข้าวสาร', price: 45 },
]
const remove = vi.fn()
const columns: Column<Row>[] = [
  { key: 'name', header: 'สินค้า', cell: (row) => row.name, sortable: true },
  { key: 'price', header: 'ราคา', cell: (row) => row.price, card: 'amount', sortable: true },
  {
    key: 'actions',
    header: 'จัดการ',
    cell: (row) => <button onClick={() => remove(row.id)}>{`ลบ ${row.name}`}</button>,
    card: 'actions',
  },
]

function show(props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  render(
    <DataTable columns={columns} rows={rows} rowKey={(row) => row.id} caption="สินค้า" {...props} />,
  )
}

/** Makes the browser say that it is a phone. */
function onPhone() {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}
afterEach(() => vi.unstubAllGlobals())

describe('DataTable', () => {
  it('stays one table with rows, cells and headers when it is shown as cards', () => {
    show({ cards: true })
    const table = screen.getByRole('table', { name: 'สินค้า' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3)
    expect(screen.getAllByText('น้ำดื่ม')).toHaveLength(1)
    // `display: grid` takes the built-in roles away, so they must be written out.
    for (const row of within(table).getAllByRole('row')) expect(row).toHaveAttribute('role', 'row')
    expect(screen.getByText('10')).toHaveAttribute('data-label', 'ราคา')
  })

  it('offers sorting in a list on a phone, where the headers are not shown', () => {
    onPhone()
    const onSortChange = vi.fn<(sort: SortState) => void>()
    show({ cards: true, sort: { key: 'name', direction: 'asc' }, onSortChange })
    fireEvent.change(screen.getByLabelText('เรียงตาม'), { target: { value: 'price' } })
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'price', direction: 'asc' })
    fireEvent.click(screen.getByRole('button', { name: /^น้อยไปมาก/ }))
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'name', direction: 'desc' })
  })

  it('has that list only on phones, and only for cards', () => {
    show({ cards: true })
    expect(screen.queryByLabelText('เรียงตาม')).not.toBeInTheDocument()
  })

  it('opens a row with a click on it, but not with a click on a button in it', () => {
    const onRowOpen = vi.fn()
    show({ onRowOpen })
    fireEvent.click(screen.getByText('ข้าวสาร'))
    expect(onRowOpen).toHaveBeenCalledExactlyOnceWith(rows[1])
    fireEvent.click(screen.getByRole('button', { name: 'ลบ ข้าวสาร' }))
    expect(remove).toHaveBeenCalledExactlyOnceWith('b')
    expect(onRowOpen).toHaveBeenCalledOnce()
  })

  it('says so when there is nothing to show', () => {
    show({ rows: [], cards: true, empty: 'ยังไม่มีสินค้า' })
    expect(screen.getByRole('cell')).toHaveTextContent('ยังไม่มีสินค้า')
  })
})
