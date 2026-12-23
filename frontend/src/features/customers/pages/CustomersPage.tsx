import { Download, Eye, Pencil, Search, Star, Trash2, UserPlus, UserSearch } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoCustomersIllustration } from '@/components/illustrations'
import {
  Badge,
  Button,
  Card,
  type Column,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Pagination,
  PHONE_QUERY,
  useMediaQuery,
} from '@/components/ui'
import { pagingOf, sortOf, useAddress, useDraft } from '@/features/reports/shared/address'
import { FormError } from '@/features/reports/shared/FormError'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { MoreActions } from '@/features/reports/shared/MoreActions'
import { PhoneFilters } from '@/features/reports/shared/PhoneFilters'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { SortSelect } from '@/features/reports/shared/SortSelect'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { type CsvColumn, datedFilename, downloadCsv } from '@/lib/export-csv'
import { formatNumber } from '@/lib/format'
import { clampPage, toSortParam } from '@/lib/paging'
import { toast } from '@/stores/toast'
import { customersApi, useCustomersPage, useDeleteCustomer } from '../api'
import { CustomerDetail, CustomerProfile } from '../components/CustomerDetail'
import { CustomerFormModal } from '../components/CustomerFormModal'
import type { Customer } from '../types'

/** Named after the API's sort fields. */
const SORT_FIELDS = ['name', 'loyaltyPoints']

export function CustomersPage() {
  const { t } = useTranslation()
  const phone = useMediaQuery(PHONE_QUERY)
  /** No room for the panel beside the list: the customer opens in a dialog. */
  const narrow = useMediaQuery('(width < 64rem)')
  /** The panel takes a third of the screen: the email, which it shows too, leaves the table. */
  const crowded = useMediaQuery('(width < 80rem)')

  const address = useAddress()
  const searched = address.kept.search || undefined
  const [search, setSearch] = useDraft(searched ?? '', (text) =>
    address.keep({ search: text }, { page: null }),
  )
  const sort = sortOf(address, SORT_FIELDS)
  const { page, pageSize, onPageChange, onPageSizeChange } = pagingOf(address)

  const remove = useDeleteCustomer()
  const [exporting, setExporting] = useState(false)
  /** The customer in the detail, as last seen in the list. */
  const [selectedSeen, setSelectedSeen] = useState<Customer | null>(null)
  const selectedId = selectedSeen?.id ?? null
  const [deleting, setDeleting] = useState<Customer | null>(null)
  const [editing, setEditing] = useState<Customer | 'new' | null>(null)

  // Searching, sorting and paging are done by the server: only one page is ever loaded.
  const [shown, setShown] = useState<{ total?: number }>({})
  const currentPage = clampPage(page, pageSize, shown.total)
  const customers = useCustomersPage(searched, {
    page: currentPage + 1,
    pageSize,
    sort: toSortParam(sort),
  })
  if (customers.data && customers.data.total !== shown.total) {
    setShown({ total: customers.data.total })
  }
  const rows = customers.data?.items ?? []
  const total = customers.data?.total ?? 0
  /** A shop that has no customers at all, as opposed to a search that finds none. */
  const noCustomers = customers.data?.total === 0 && !searched && !customers.isPlaceholderData

  // Taken from the list when it is on the current page, so the detail shows fresh points after
  // each change; otherwise it keeps what it had while the list moves to another page.
  const selected = rows.find((customer) => customer.id === selectedId) ?? selectedSeen

  /** Exports every customer matching the search, not just the visible page. */
  async function exportCsv() {
    const exportColumns: CsvColumn<Customer>[] = [
      { header: t('customers.firstName'), value: (customer) => customer.firstName },
      { header: t('customers.lastName'), value: (customer) => customer.lastName },
      { header: t('customers.email'), value: (customer) => customer.email },
      { header: t('customers.phone'), value: (customer) => customer.phone },
      { header: t('customers.points'), value: (customer) => customer.loyaltyPoints },
    ]
    setExporting(true)
    try {
      const all = await customersApi.list(searched, toSortParam(sort))
      downloadCsv(datedFilename('customers'), all, exportColumns)
    } catch {
      toast.error(t('common.exportFailed'))
    } finally {
      setExporting(false)
    }
  }

  function confirmDelete() {
    if (!deleting) return
    remove.mutate(deleting.id, {
      onSuccess: () => {
        toast.success(t('customers.deleted'))
        if (deleting.id === selectedId) setSelectedSeen(null)
        setDeleting(null)
      },
    })
  }

  function closeQuestion() {
    if (remove.isPending) return
    remove.reset()
    setDeleting(null)
  }

  const points = (customer: Customer) => (
    <Badge tone="primary" icon={Star}>
      <span className="tabular-nums">{formatNumber(customer.loyaltyPoints)}</span>
    </Badge>
  )

  const columns: Column<Customer>[] = [
    {
      key: 'name',
      header: t('customers.name'),
      sortable: true,
      cell: (customer) => <span className="font-medium">{customer.fullName}</span>,
    },
    ...(crowded && !narrow
      ? []
      : ([
          {
            key: 'email',
            header: t('customers.email'),
            cell: (customer) => (
              <span className="[overflow-wrap:anywhere]">{customer.email ?? '–'}</span>
            ),
          },
        ] satisfies Column<Customer>[])),
    { key: 'phone', header: t('customers.phone'), cell: (customer) => customer.phone ?? '–' },
    {
      key: 'loyaltyPoints',
      header: t('customers.points'),
      align: 'right',
      sortable: true,
      cell: points,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      cell: (customer) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('customers.viewNamed', { name: customer.fullName })}
            aria-pressed={customer.id === selectedId}
            onClick={() => setSelectedSeen(customer)}
          >
            <Eye className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('customers.editNamed', { name: customer.fullName })}
            title={t('customers.editCustomer')}
            onClick={() => setEditing(customer)}
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="danger-ghost"
            size="icon-sm"
            aria-label={t('customers.deleteNamed', { name: customer.fullName })}
            onClick={() => setDeleting(customer)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ),
    },
  ]

  /** A card on a phone. Editing and deleting are in the detail that the name opens. */
  const cardColumns: Column<Customer>[] = [
    {
      key: 'name',
      header: t('customers.name'),
      cell: (customer) => (
        <button
          type="button"
          aria-label={t('customers.viewNamed', { name: customer.fullName })}
          onClick={() => setSelectedSeen(customer)}
          className="min-h-11 text-left font-medium [overflow-wrap:anywhere]"
        >
          {customer.fullName}
          <span className="block text-sm font-normal text-muted">
            {customer.phone ?? customer.email ?? '–'}
          </span>
        </button>
      ),
    },
    { key: 'loyaltyPoints', header: t('customers.points'), card: 'amount', cell: points },
  ]

  const addButton = (
    <Button onClick={() => setEditing('new')}>
      <UserPlus className="size-5" aria-hidden="true" />
      {t('customers.addCustomer')}
    </Button>
  )
  const exportButton = (
    <Button
      variant="secondary"
      disabled={total === 0}
      loading={exporting}
      onClick={() => void exportCsv()}
    >
      {!exporting && <Download className="size-5" aria-hidden="true" />}
      {t('common.exportCsv')}
    </Button>
  )

  return (
    <>
      <PageHeader
        title={t('nav.customers')}
        actions={
          // A shop without customers finds the button in the middle of the page instead.
          !noCustomers && (
            <>
              {phone ? <MoreActions>{() => exportButton}</MoreActions> : exportButton}
              {addButton}
            </>
          )
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card title={phone ? undefined : t('customers.list')} className="min-w-0 lg:col-span-2">
          <div className="mb-3 flex items-center gap-2">
            <div className="min-w-0 flex-1 md:max-w-md">
              <Input
                label={t('common.search')}
                labelHidden
                type="search"
                compact
                placeholder={t('customers.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                leading={<Search className="size-5" />}
              />
            </div>
            {phone && (
              <PhoneFilters count={0} onClear={() => address.change({ sort: null, page: null })}>
                <SortSelect
                  address={address}
                  fields={[
                    { key: 'name', label: t('customers.name'), text: true },
                    { key: 'loyaltyPoints', label: t('customers.points') },
                  ]}
                />
              </PhoneFilters>
            )}
          </div>

          {customers.data ? (
            <div className={cn('transition-opacity', customers.isPlaceholderData && 'opacity-60')}>
              {rows.length === 0 ? (
                <EmptyState
                  title={t(searched ? 'customers.noMatch' : 'customers.empty')}
                  illustration={<NoCustomersIllustration />}
                  action={noCustomers && addButton}
                />
              ) : (
                <DataTable
                  caption={t('customers.list')}
                  columns={phone ? cardColumns : columns}
                  rows={rows}
                  rowKey={(customer) => customer.id}
                  cards
                  onRowOpen={setSelectedSeen}
                  sort={sort}
                  onSortChange={(next) =>
                    address.change({ sort: toSortParam(next) ?? null, page: null })
                  }
                />
              )}
              {total > 0 && (
                <Pagination
                  page={currentPage}
                  pageSize={pageSize}
                  total={total}
                  onPageChange={onPageChange}
                  onPageSizeChange={onPageSizeChange}
                />
              )}
            </div>
          ) : cannotLoad(customers) ? (
            <LoadProblem query={customers} />
          ) : (
            <Skeleton className="min-h-60" />
          )}
        </Card>

        {!narrow &&
          !noCustomers &&
          (selected ? (
            <CustomerDetail key={selected.id} customer={selected} />
          ) : (
            <Card>
              <EmptyState
                title={t('customers.selectPrompt')}
                illustration={<UserSearch className="size-12" />}
              />
            </Card>
          ))}
      </div>

      {narrow && selected && (
        <Modal
          open
          onClose={() => setSelectedSeen(null)}
          title={selected.fullName}
          phone="full"
          dirty={false}
          footer={
            <Button variant="secondary" onClick={() => setEditing(selected)}>
              <Pencil className="size-5" aria-hidden="true" />
              {t('customers.editCustomer')}
            </Button>
          }
        >
          <CustomerProfile key={selected.id} customer={selected} />
          <div className="mt-6 border-t border-border pt-4">
            <Button variant="danger-ghost" onClick={() => setDeleting(selected)}>
              <Trash2 className="size-5" aria-hidden="true" />
              {t('customers.deleteTitle')}
            </Button>
          </div>
        </Modal>
      )}

      {editing && (
        <CustomerFormModal
          key={editing === 'new' ? 'new' : editing.id}
          customer={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        title={t('customers.deleteTitle')}
        confirmLabel={t('common.delete')}
        danger
        loading={remove.isPending}
        onConfirm={confirmDelete}
        onCancel={closeQuestion}
      >
        <div className="flex flex-col gap-3">
          <p>{t('customers.deleteConfirm', { name: deleting?.fullName })}</p>
          <FormError
            message={remove.isError ? errorMessage(remove.error, t('common.error')) : null}
          />
        </div>
      </ConfirmDialog>
    </>
  )
}
