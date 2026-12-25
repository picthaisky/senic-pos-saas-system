import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { InstallNotice } from '@/components/install/InstallNotice'
import { Button, Chip, ChipGroup, EmptyState, ErrorState, Spinner } from '@/components/ui'
import type { InventoryItem } from '@/features/inventory/types'
import { formatDateTime } from '@/lib/format'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useCartStore } from '../cart-store'
import { syncCatalog, useCatalog } from '../offline/catalog'
import { addProduct } from '../products'
import { focusSearch, hasMouse } from '../till-ui'
import { useProductSearch } from '../useProductSearch'
import { ProductCard } from './ProductCard'

/** Cards drawn at once. Thousands would make the first look at the till slow. */
const PAGE = 60

const byThaiName = new Intl.Collator('th').compare

/** What can be sold now comes first, then by name. */
function inShopOrder(items: InventoryItem[]): InventoryItem[] {
  const sorted = [...items].sort((a, b) => byThaiName(a.name, b.name))
  return [...sorted.filter((i) => i.quantity > 0), ...sorted.filter((i) => i.quantity <= 0)]
}

/** The category of an item that has none. Not null, which stands for "all of them". */
const NONE = ''
const categoryOf = (item: InventoryItem) => item.category?.trim() || NONE

interface ProductGridProps {
  /** The text in the search box. */
  text: string
  onClearText: () => void
  category: string | null
  onCategory: (category: string | null) => void
}

/** Every item of the shop from the copy on this device, narrowed by the text and the category. */
export function ProductGrid({ text, onClearText, category, onCategory }: ProductGridProps) {
  const { t } = useTranslation()
  const all = useCatalog((state) => state.items)
  const isRead = useCatalog((state) => state.tenantId !== null)
  const syncedAt = useCatalog((state) => state.syncedAt)
  const refreshFailed = useCatalog((state) => state.refreshFailed)
  const online = useNetworkStore((state) => state.online)
  const search = useProductSearch(text)
  const query = text.trim()

  const categories = useMemo(
    () =>
      [...new Set(all.map(categoryOf))].sort((a, b) => (a && b ? byThaiName(a, b) : a ? -1 : 1)),
    [all],
  )
  const withPicture = useMemo(() => all.some((item) => item.imageUrl), [all])
  // A category can disappear while it is chosen: its last item was closed for sale.
  const chosen = category !== null && categories.includes(category) ? category : null

  const ordered = useMemo(() => inShopOrder(search.items), [search.items])
  const items = useMemo(
    () => (chosen === null ? ordered : ordered.filter((item) => categoryOf(item) === chosen)),
    [ordered, chosen],
  )

  if (!isRead || (!syncedAt && online && !refreshFailed && all.length === 0)) {
    return (
      <div className="flex flex-1 items-center justify-center gap-3 text-muted">
        <Spinner className="size-6 text-primary" />
        <span>{t('pos.grid.loading')}</span>
      </div>
    )
  }

  return (
    <>
      {categories.length > 1 && (
        <div className="shrink-0 px-3 pb-2 md:px-4">
          <ChipGroup label={t('pos.grid.categories')} scroll>
            <Chip pressed={chosen === null} onClick={() => onCategory(null)}>
              {t('pos.grid.all')}
            </Chip>
            {categories.map((name) => (
              <Chip key={name} pressed={chosen === name} onClick={() => onCategory(name)}>
                {name || t('pos.grid.noCategory')}
              </Chip>
            ))}
          </ChipGroup>
        </div>
      )}
      <CardList
        // Another selection starts again at the top, with the first cards.
        key={`${chosen}\n${query}`}
        items={items}
        source={search.source}
        withPicture={withPicture}
        empty={
          search.isAsking ? (
            <p role="status" className="py-10 text-center text-muted">
              {t('pos.grid.lookingUp')}
            </p>
          ) : query ? (
            <EmptyState
              title={t('pos.noResults', { query })}
              action={
                <Button variant="secondary" onClick={onClearText}>
                  {t('pos.grid.clearSearch')}
                </Button>
              }
            />
          ) : (
            <NothingToSell />
          )
        }
        footnote={
          <>
            {!query && chosen === null && <InstallNotice onTill />}
            {online && syncedAt && refreshFailed && (
              <p role="status" className="flex flex-wrap items-center gap-x-3 text-sm text-warning">
                {t('pos.grid.refreshFailed', { time: formatDateTime(syncedAt) })}
                <Button variant="ghost" onClick={() => void syncCatalog()}>
                  {t('common.retry')}
                </Button>
              </p>
            )}
          </>
        }
      />
    </>
  )
}

/** Why there is not a single item, and what to do about it. */
function NothingToSell() {
  const { t } = useTranslation()
  const syncedAt = useCatalog((state) => state.syncedAt)
  const online = useNetworkStore((state) => state.online)
  const managesItems = useAuthStore((state) => hasAnyRole(state.user, ['Admin', 'Owner']))

  if (!syncedAt) {
    return online ? (
      <ErrorState
        message={t('common.loadFailed')}
        action={
          <Button variant="secondary" onClick={() => void syncCatalog()}>
            {t('common.retry')}
          </Button>
        }
      />
    ) : (
      <EmptyState title={t('offline.catalogNeverSynced')} />
    )
  }
  return managesItems ? (
    <EmptyState
      title={t('pos.grid.emptyManager')}
      action={
        <Link
          to="/inventory"
          className="inline-flex h-11 items-center rounded-lg bg-primary px-4 font-medium text-primary-fg hover:bg-primary-strong"
        >
          {t('inventory.addItem')}
        </Link>
      }
    />
  ) : (
    <EmptyState title={t('pos.grid.emptyCashier')} />
  )
}

interface CardListProps {
  items: InventoryItem[]
  source: 'device' | 'server'
  withPicture: boolean
  empty: React.ReactNode
  footnote: React.ReactNode
}

function CardList({ items, source, withPicture, empty, footnote }: CardListProps) {
  const { t } = useTranslation()
  const lines = useCartStore((state) => state.lines)
  const [shown, setShown] = useState(PAGE)
  const more = useRef<HTMLButtonElement>(null)
  const left = items.length - shown

  const inCart = useMemo(
    () => new Map(lines.map((line) => [line.inventoryItemId, line.quantity])),
    [lines],
  )
  const add = useMemo(
    () => (item: InventoryItem, byMouse: boolean) => {
      void addProduct(item, source)
      // The next thing typed is a search. Someone who uses the keyboard keeps their place.
      if (byMouse && hasMouse()) focusSearch()
    },
    [source],
  )

  // The next cards come by themselves when the end is near; the button is for the keyboard.
  useEffect(() => {
    const button = more.current
    if (!button || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setShown((count) => count + PAGE),
      { rootMargin: '400px' },
    )
    observer.observe(button)
    return () => observer.disconnect()
  }, [shown, left])

  return (
    <div
      role="region"
      aria-label={t('pos.grid.title')}
      // Relative: the hidden texts in the cards are placed against it, not against the page.
      className="relative min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-4 md:px-4"
    >
      {footnote}
      {items.length === 0 ? (
        empty
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {items.slice(0, shown).map((item) => (
            <li key={item.id}>
              <ProductCard
                item={item}
                inCart={inCart.get(item.id) ?? 0}
                withPicture={withPicture}
                onAdd={add}
              />
            </li>
          ))}
        </ul>
      )}
      {left > 0 && (
        <div className="flex justify-center pt-4">
          <Button ref={more} variant="secondary" onClick={() => setShown((count) => count + PAGE)}>
            {t('pos.grid.showMore', { count: Math.min(left, PAGE) })}
          </Button>
        </div>
      )}
    </div>
  )
}
