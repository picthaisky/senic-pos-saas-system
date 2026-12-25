import {
  Download,
  FileUp,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoProductsIllustration } from '@/components/illustrations'
import {
  Badge,
  Button,
  Card,
  Chip,
  type Column,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Input,
  PageHeader,
  Pagination,
  PHONE_QUERY,
  Select,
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
import { useFeature } from '@/features/subscription/api'
import { LockedFeatureButton } from '@/features/subscription/components/LockedFeatureButton'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/cn'
import { type CsvColumn, datedFilename, downloadCsv } from '@/lib/export-csv'
import { formatCurrency, formatNumber } from '@/lib/format'
import { clampPage, toSortParam } from '@/lib/paging'
import { toast } from '@/stores/toast'
import {
  inventoryApi,
  useDeleteInventoryItem,
  useInventoryCategories,
  useInventoryPage,
} from '../api'
import { ImportItemsModal } from '../components/ImportItemsModal'
import { ItemFormModal } from '../components/ItemFormModal'
import { type InventoryItem, isLowStock, smallPicture } from '../types'

/** Named after the API's sort fields. */
const SORT_FIELDS = ['name', 'price', 'quantity']

export function InventoryPage() {
  const { t } = useTranslation()
  const canImport = useFeature('item_import')
  const phone = useMediaQuery(PHONE_QUERY)
  /** An upright tablet: the least used columns make room for the buttons of a row. */
  const narrow = useMediaQuery('(width < 64rem)')

  const address = useAddress()
  const { params, change } = address
  const [search, setSearch] = useDraft(params.get('search') ?? '', (text) =>
    change({ search: text || null, page: null }),
  )
  const category = params.get('category') ?? ''
  const lowStockOnly = params.get('lowStock') === '1'
  const negativeOnly = params.get('negativeStock') === '1'
  const active = { true: true, false: false }[params.get('isActive') ?? '']
  const sort = sortOf(address, SORT_FIELDS)
  const { page, pageSize, onPageChange, onPageSizeChange } = pagingOf(address)
  /** `'new'` opens an empty form, an item opens it for editing. */
  const [editing, setEditing] = useState<InventoryItem | 'new' | null>(null)
  const [deleting, setDeleting] = useState<InventoryItem | null>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)

  const filter = {
    search: params.get('search') || undefined,
    category: category || undefined,
    isActive: active,
    lowStock: lowStockOnly || undefined,
    negativeStock: negativeOnly || undefined,
  }
  const filterCount = [category !== '', lowStockOnly, negativeOnly, active !== undefined].filter(
    Boolean,
  ).length
  const filtered = filterCount > 0 || !!filter.search
  // Searching, sorting and paging are done by the server: only one page is ever loaded.
  const [shown, setShown] = useState<{ total?: number }>({})
  const currentPage = clampPage(page, pageSize, shown.total)
  const inventory = useInventoryPage(filter, {
    page: currentPage + 1,
    pageSize,
    sort: toSortParam(sort),
  })
  // Remembered so that a list that became shorter (a filter, a deletion) falls back to its
  // last page instead of showing an empty one.
  if (inventory.data && inventory.data.total !== shown.total) {
    setShown({ total: inventory.data.total })
  }
  const rows = inventory.data?.items ?? []
  const total = inventory.data?.total ?? 0
  /** A shop that has no items at all, as opposed to a filter that matches none. */
  const noItems = inventory.data?.total === 0 && !filtered && !inventory.isPlaceholderData
  const categories = useInventoryCategories()
  const remove = useDeleteInventoryItem()

  function clearFilters() {
    setSearch('')
    change({
      search: null,
      category: null,
      lowStock: null,
      negativeStock: null,
      isActive: null,
      page: null,
    })
  }

  /** Exports every row matching the current filters and sort, not just the visible page. */
  async function exportCsv() {
    const exportColumns: CsvColumn<InventoryItem>[] = [
      { header: t('inventory.name'), value: (item) => item.name },
      { header: t('inventory.sku'), value: (item) => item.sku },
      { header: t('inventory.barcode'), value: (item) => item.barcode },
      { header: t('inventory.category'), value: (item) => item.category },
      { header: t('inventory.price'), value: (item) => item.price },
      { header: t('inventory.cost'), value: (item) => item.cost },
      { header: t('inventory.quantity'), value: (item) => item.quantity },
      { header: t('inventory.minimumStock'), value: (item) => item.minimumStock },
      {
        header: t('inventory.status'),
        value: (item) => (item.isActive ? t('inventory.active') : t('inventory.inactive')),
      },
    ]
    setExporting(true)
    try {
      const all = await inventoryApi.list(filter, toSortParam(sort))
      downloadCsv(datedFilename('inventory'), all, exportColumns)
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
        toast.success(t('inventory.deleted'))
        setDeleting(null)
        // On a phone the question was asked from the form of this item.
        setEditing(null)
      },
    })
  }

  function closeQuestion() {
    if (remove.isPending) return
    remove.reset()
    setDeleting(null)
  }

  const columns: Column<InventoryItem>[] = [
    {
      key: 'name',
      header: t('inventory.name'),
      sortable: true,
      cell: (item) => (
        <span className="flex items-center gap-3">
          <Thumbnail item={item} />
          <span className="font-medium">{item.name}</span>
        </span>
      ),
    },
    { key: 'sku', header: t('inventory.sku'), cell: (item) => item.sku },
    ...(narrow
      ? []
      : ([
          { key: 'barcode', header: t('inventory.barcode'), cell: (item) => item.barcode ?? '–' },
          {
            key: 'category',
            header: t('inventory.category'),
            cell: (item) => (item.category ? <Badge icon={null}>{item.category}</Badge> : '–'),
          },
        ] satisfies Column<InventoryItem>[])),
    {
      key: 'price',
      header: t('inventory.price'),
      align: 'right',
      sortable: true,
      cell: (item) => formatCurrency(item.price),
    },
    {
      key: 'quantity',
      header: t('inventory.quantity'),
      align: 'right',
      sortable: true,
      cell: (item) =>
        item.quantity < 0 ? (
          <StockBadge item={item} />
        ) : isLowStock(item) ? (
          <span className="inline-flex items-center gap-1 font-semibold text-danger">
            <TriangleAlert className="size-4" aria-label={t('inventory.lowStock')} />
            {formatNumber(item.quantity)}
          </span>
        ) : (
          formatNumber(item.quantity)
        ),
    },
    {
      key: 'status',
      header: t('inventory.status'),
      cell: (item) =>
        item.isActive ? (
          <Badge tone="success">{t('inventory.active')}</Badge>
        ) : (
          <Badge>{t('inventory.inactive')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      cell: (item) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('inventory.editNamed', { name: item.name })}
            onClick={() => setEditing(item)}
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="danger-ghost"
            size="icon-sm"
            aria-label={t('inventory.deleteNamed', { name: item.name })}
            onClick={() => setDeleting(item)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ),
    },
  ]

  /** A card on a phone. Deleting is at the end of the form that the name opens. */
  const cardColumns: Column<InventoryItem>[] = [
    {
      key: 'name',
      header: t('inventory.name'),
      cell: (item) => (
        <span className="flex items-center gap-3">
          <Thumbnail item={item} />
          <span className="min-w-0">
            <button
              type="button"
              aria-label={t('inventory.editNamed', { name: item.name })}
              onClick={() => setEditing(item)}
              className="min-h-11 text-left font-medium [overflow-wrap:anywhere]"
            >
              {item.name}
              <span className="block text-sm font-normal text-muted">
                {item.isActive ? item.sku : `${item.sku} · ${t('inventory.inactive')}`}
              </span>
            </button>
          </span>
        </span>
      ),
    },
    {
      key: 'price',
      header: t('inventory.price'),
      card: 'amount',
      cell: (item) => (
        <span className="flex flex-col items-end gap-1">
          <span className="tabular-nums">{formatCurrency(item.price)}</span>
          <StockBadge item={item} />
        </span>
      ),
    },
  ]

  const categorySelect = (
    <Select
      label={t('inventory.category')}
      labelHidden={!phone}
      compact
      value={category}
      onChange={(event) => change({ category: event.target.value || null, page: null })}
    >
      <option value="">{t('inventory.allCategories')}</option>
      {/* One from an old link is offered too: the field must say what is filtered. */}
      {[...new Set([...(categories.data ?? []), ...(category ? [category] : [])])].map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </Select>
  )
  const statusSelect = (
    <Select
      label={t('inventory.status')}
      labelHidden={!phone}
      compact
      value={active === undefined ? '' : String(active)}
      onChange={(event) => change({ isActive: event.target.value || null, page: null })}
    >
      <option value="">{t('inventory.allStatuses')}</option>
      <option value="true">{t('inventory.active')}</option>
      <option value="false">{t('inventory.inactive')}</option>
    </Select>
  )
  const lowStockChip = (
    <Chip
      compact={!phone}
      pressed={lowStockOnly}
      onClick={() => change({ lowStock: lowStockOnly ? null : '1', page: null })}
    >
      <TriangleAlert className="size-4" aria-hidden="true" />
      {t('inventory.lowStock')}
    </Chip>
  )
  // Offered only where a link has set it (the dashboard's): few shops ever need it.
  const negativeChip = negativeOnly && (
    <Chip compact={!phone} pressed onClick={() => change({ negativeStock: null, page: null })}>
      {t('inventory.negativeStock')}
    </Chip>
  )

  const addButton = (
    <Button onClick={() => setEditing('new')}>
      <Plus className="size-5" aria-hidden="true" />
      {t('inventory.addItem')}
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
  const importButton = (close?: () => void) =>
    canImport ? (
      <Button
        variant="secondary"
        onClick={() => {
          close?.()
          setImporting(true)
        }}
      >
        <FileUp className="size-5" aria-hidden="true" />
        {t('import.open')}
      </Button>
    ) : (
      <LockedFeatureButton label={t('import.open')} />
    )

  return (
    <>
      <PageHeader
        title={t('nav.inventory')}
        actions={
          // An empty shop finds the two buttons in the middle of the page instead.
          noItems ? null : phone ? (
            <>
              <MoreActions>
                {(close) => (
                  <>
                    {importButton(close)}
                    {exportButton}
                  </>
                )}
              </MoreActions>
              {addButton}
            </>
          ) : (
            <>
              {exportButton}
              {importButton()}
              {addButton}
            </>
          )
        }
      />

      <Card>
        <div className="mb-3 flex items-center gap-2 md:flex-wrap">
          <div className="min-w-0 flex-1 md:min-w-64">
            <Input
              label={t('common.search')}
              labelHidden
              type="search"
              compact
              placeholder={t('inventory.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              leading={<Search className="size-5" />}
            />
          </div>
          {phone ? (
            <PhoneFilters count={filterCount} onClear={clearFilters}>
              {categorySelect}
              {statusSelect}
              <div className="flex flex-wrap gap-2">
                {lowStockChip}
                {negativeChip}
              </div>
              <SortSelect
                address={address}
                fields={[
                  { key: 'name', label: t('inventory.name'), text: true },
                  { key: 'price', label: t('inventory.price') },
                  { key: 'quantity', label: t('inventory.quantity') },
                ]}
              />
            </PhoneFilters>
          ) : (
            <>
              <div className="w-44">{categorySelect}</div>
              <div className="w-36">{statusSelect}</div>
              {lowStockChip}
              {negativeChip}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.refresh')}
                title={t('common.refresh')}
                loading={inventory.isFetching && !inventory.isPending}
                onClick={() => void inventory.refetch()}
              >
                {!(inventory.isFetching && !inventory.isPending) && (
                  <RefreshCw className="size-5" aria-hidden="true" />
                )}
              </Button>
            </>
          )}
        </div>

        {inventory.data ? (
          <div className={cn('transition-opacity', inventory.isPlaceholderData && 'opacity-60')}>
            {rows.length === 0 ? (
              <EmptyState
                title={t(filtered ? 'inventory.noMatch' : 'inventory.empty')}
                illustration={<NoProductsIllustration />}
                action={
                  filtered ? (
                    <Button variant="secondary" onClick={clearFilters}>
                      {t('filters.clear')}
                    </Button>
                  ) : (
                    noItems && (
                      <>
                        {importButton()}
                        {addButton}
                      </>
                    )
                  )
                }
              />
            ) : (
              <DataTable
                caption={t('nav.inventory')}
                columns={phone ? cardColumns : columns}
                rows={rows}
                rowKey={(item) => item.id}
                cards
                onRowOpen={setEditing}
                sort={sort}
                onSortChange={(next) => change({ sort: toSortParam(next) ?? null, page: null })}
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
        ) : cannotLoad(inventory) ? (
          <LoadProblem query={inventory} />
        ) : (
          <Skeleton className="min-h-80" />
        )}
      </Card>

      {editing && (
        <ItemFormModal
          key={editing === 'new' ? 'new' : editing.id}
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDelete={phone && editing !== 'new' ? () => setDeleting(editing) : undefined}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        title={t('inventory.deleteTitle')}
        confirmLabel={t('common.delete')}
        danger
        loading={remove.isPending}
        onConfirm={confirmDelete}
        onCancel={closeQuestion}
      >
        <div className="flex flex-col gap-3">
          <p>{t('inventory.deleteConfirm', { name: deleting?.name })}</p>
          <FormError
            message={remove.isError ? errorMessage(remove.error, t('common.error')) : null}
          />
        </div>
      </ConfirmDialog>
      {importing && <ImportItemsModal onClose={() => setImporting(false)} />}
    </>
  )
}

function Thumbnail({ item }: { item: InventoryItem }) {
  return item.imageUrl ? (
    <img
      src={smallPicture(item.imageUrl)}
      alt=""
      loading="lazy"
      className="size-10 shrink-0 rounded-tile border border-border object-cover"
    />
  ) : (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-tile bg-neutral-soft text-muted"
    >
      <Package className="size-5" />
    </span>
  )
}

/** The stock in words, for a card that has no header above the number. */
function StockBadge({ item }: { item: InventoryItem }) {
  const { t } = useTranslation()
  const number = formatNumber(Math.abs(item.quantity))
  if (item.quantity < 0) {
    return (
      <Badge tone="danger" icon={TriangleAlert}>
        {t('inventory.negativeLeft', { number })}
      </Badge>
    )
  }
  if (item.quantity <= 0) return <Badge tone="danger">{t('inventory.outOfStock')}</Badge>
  if (isLowStock(item)) {
    return (
      <Badge tone="warning" icon={TriangleAlert}>
        {t('inventory.lowLeft', { number })}
      </Badge>
    )
  }
  return <Badge icon={null}>{t('inventory.left', { number })}</Badge>
}
