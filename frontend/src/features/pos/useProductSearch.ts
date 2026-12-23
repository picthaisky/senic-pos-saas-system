import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { InventoryItem } from '@/features/inventory/types'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useNetworkStore } from '@/stores/network'
import { matchesSearch, searchProducts, useCatalog } from './offline/catalog'

export interface ProductSearch {
  items: InventoryItem[]
  /** Pass it on to `addProduct`. */
  source: 'device' | 'server'
  /** True while the server is asked for something this device does not have. */
  isAsking: boolean
}

const NONE: InventoryItem[] = []

/**
 * Items for a text as it is typed, from the copy on this device (all of them for an empty text).
 * Only when nothing here matches is the server asked: the item may be new.
 */
export function useProductSearch(text: string): ProductSearch {
  const items = useCatalog((state) => state.items)
  const online = useNetworkStore((state) => state.online)
  const term = text.trim()
  const here = useMemo(
    () => (term ? items.filter((item) => matchesSearch(item, term)) : items),
    [items, term],
  )

  const settled = useDebouncedValue(term, 300)
  const wanted = online && term.length > 1 && here.length === 0
  const server = useQuery({
    queryKey: ['pos', 'new-items', settled],
    queryFn: () => searchProducts(settled),
    enabled: wanted && settled === term,
    staleTime: 0,
    retry: false,
  })

  if (here.length > 0 || !wanted) return { items: here, source: 'device', isAsking: false }
  const found = settled === term ? server.data : undefined
  return {
    items: found?.result ?? NONE,
    source: 'server',
    isAsking: !found && !server.isError,
  }
}
