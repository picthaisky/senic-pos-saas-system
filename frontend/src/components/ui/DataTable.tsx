import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { Button } from './Button'
import { Select } from './Field'
import { PageSpinner } from './Spinner'
import { PHONE_QUERY, useMediaQuery } from './use-media-query'

export interface SortState {
  key: string
  direction: 'asc' | 'desc'
}

/**
 * Where a cell goes when a row is shown as a card on a phone:
 *
 *   title                 amount
 *   subtitle               badge
 *   Header of a detail     value
 *                        actions
 */
type CardSlot = 'title' | 'amount' | 'subtitle' | 'badge' | 'detail' | 'actions' | 'hidden'

export interface Column<T> {
  key: string
  header: string
  cell: (row: T) => ReactNode
  align?: 'left' | 'right' | 'center'
  /** Makes the header a button that toggles sorting by this column's `key`. */
  sortable?: boolean
  /** Place in the card (see `cards`). The first column is the title, any other a detail. */
  card?: CardSlot
}

interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  loading?: boolean
  /** Shown when there are no rows; defaults to a generic "no data" message. */
  empty?: ReactNode
  /** Accessible name for the table. */
  caption: string
  sort?: SortState | null
  onSortChange?: (sort: SortState) => void
  /** Shows each row as a card below 768 px, instead of a table that scrolls sideways. */
  cards?: boolean
  /**
   * A click anywhere on a row, as a shortcut. The row must also hold a button that does the
   * same: a row cannot be reached with the keyboard.
   */
  onRowOpen?: (row: T) => void
}

const alignClass = {
  left: 'text-left',
  right: 'text-right tabular-nums',
  center: 'text-center',
}

const cardClass: Record<CardSlot, string> = {
  title:
    'max-md:col-start-1 max-md:row-start-1 max-md:text-left max-md:text-base max-md:font-medium',
  amount:
    'max-md:col-start-2 max-md:row-start-1 max-md:text-right max-md:text-base max-md:font-semibold',
  subtitle: 'max-md:col-start-1 max-md:row-start-2 max-md:text-left max-md:text-muted',
  badge: 'max-md:col-start-2 max-md:row-start-2 max-md:text-right',
  detail:
    'max-md:col-span-2 max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-4 max-md:text-right max-md:before:shrink-0 max-md:before:text-muted max-md:before:content-[attr(data-label)]',
  actions: 'max-md:col-span-2 max-md:flex max-md:justify-end',
  hidden: 'max-md:hidden',
}

const INTERACTIVE = 'a, button, input, select, textarea, label'

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  empty,
  caption,
  sort,
  onSortChange,
  cards = false,
  onRowOpen,
}: DataTableProps<T>) {
  const { t } = useTranslation()
  const phone = useMediaQuery(PHONE_QUERY)

  if (loading) return <PageSpinner />

  function toggleSort(key: string) {
    const direction = sort?.key === key && sort.direction === 'asc' ? 'desc' : 'asc'
    onSortChange?.({ key, direction })
  }

  function openRow(event: MouseEvent, row: T) {
    if ((event.target as Element).closest(INTERACTIVE)) return
    if (window.getSelection()?.toString()) return // someone is copying a number from the row
    onRowOpen?.(row)
  }

  const slotOf = (column: Column<T>, index: number): CardSlot =>
    column.card ?? (index === 0 ? 'title' : 'detail')
  const sortable = columns.filter((column) => column.sortable)
  // `display: grid` on a table row makes browsers forget that it is one, so the roles are named.
  const role = (name: string) => (cards ? name : undefined)

  return (
    <div className="overflow-x-auto">
      {/* The headers are not shown on cards, so sorting needs a place of its own there. */}
      {cards && phone && sortable.length > 0 && (
        <div className="flex items-end gap-2 p-1 pb-3">
          <div className="min-w-0 flex-1">
            <Select
              label={t('table.sortBy')}
              value={sort?.key ?? ''}
              onChange={(event) =>
                onSortChange?.({ key: event.target.value, direction: sort?.direction ?? 'asc' })
              }
            >
              {!sort && <option value="" disabled />}
              {sortable.map((column) => (
                <option key={column.key} value={column.key}>
                  {column.header}
                </option>
              ))}
            </Select>
          </div>
          {sort && (
            <Button
              variant="secondary"
              size="icon"
              aria-label={t(sort.direction === 'asc' ? 'table.ascending' : 'table.descending')}
              onClick={() => toggleSort(sort.key)}
            >
              {sort.direction === 'asc' ? (
                <ArrowUp className="size-5" />
              ) : (
                <ArrowDown className="size-5" />
              )}
            </Button>
          )}
        </div>
      )}
      <table
        role={role('table')}
        className={cn('w-full border-collapse text-sm', cards && 'max-md:block')}
      >
        <caption className="sr-only">{caption}</caption>
        <thead role={role('rowgroup')} className={cn(cards && 'max-md:hidden')}>
          <tr role={role('row')} className="border-b border-border text-muted">
            {columns.map((column) => {
              const active = sort?.key === column.key ? sort.direction : null
              const SortIcon =
                active === 'asc' ? ArrowUp : active === 'desc' ? ArrowDown : ArrowUpDown
              return (
                <th
                  key={column.key}
                  scope="col"
                  role={role('columnheader')}
                  aria-sort={
                    column.sortable
                      ? active === 'asc'
                        ? 'ascending'
                        : active === 'desc'
                          ? 'descending'
                          : 'none'
                      : undefined
                  }
                  className={cn(
                    'px-3 font-medium whitespace-nowrap',
                    column.sortable ? 'py-0' : 'py-2.5',
                    alignClass[column.align ?? 'left'],
                  )}
                >
                  {column.sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(column.key)}
                      className={cn(
                        'inline-flex min-h-11 cursor-pointer items-center gap-1 rounded hover:text-fg',
                        active && 'text-fg',
                      )}
                    >
                      {column.header}
                      <SortIcon className="size-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody role={role('rowgroup')} className={cn(cards && 'max-md:block')}>
          {rows.length === 0 ? (
            <tr role={role('row')} className={cn(cards && 'max-md:block')}>
              <td
                role={role('cell')}
                colSpan={columns.length}
                className={cn('px-3 py-10 text-center text-muted', cards && 'max-md:block')}
              >
                {empty ?? t('common.noData')}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                role={role('row')}
                onClick={onRowOpen && ((event) => openRow(event, row))}
                className={cn(
                  'border-b border-border last:border-0 hover:bg-surface-hover',
                  onRowOpen && 'cursor-pointer',
                  cards &&
                    'max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-4 max-md:gap-y-1 max-md:px-1 max-md:py-3',
                )}
              >
                {columns.map((column, index) => (
                  <td
                    key={column.key}
                    role={role('cell')}
                    data-label={cards ? column.header : undefined}
                    className={cn(
                      'px-3 py-2.5',
                      alignClass[column.align ?? 'left'],
                      cards && 'max-md:p-0',
                      cards && cardClass[slotOf(column, index)],
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
