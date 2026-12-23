import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CUSTOMERS_KEY, customersApi } from '@/features/customers/api'
import type { Customer } from '@/features/customers/types'
import { api } from '@/lib/api'
import { MAX_PAGE_SIZE } from '@/lib/paging'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useNetworkStore } from '@/stores/network'
import { useCartStore } from './cart-store'

// Finding the customer of a bill. Online the server is asked, a page at a time. For the time
// without a connection a list is loaded once per opening of the till, and only in a shop small
// enough for it. It stays in memory: names and phone numbers are not written to a shared device.

/** Above this many customers there is no list for the time offline. */
export const KEEP_AT_MOST = 1000
const SHOWN = 20

const LIST_KEY = ['pos', 'customers'] as const
const oneKey = (id: string | null) => [...CUSTOMERS_KEY, 'one', id] as const

const digitsOf = (text: string) => text.replace(/\D/g, '')

/** Every word must be in the name; or the text is part of the phone number. */
export function matchesCustomer(customer: Customer, text: string): boolean {
  const name = customer.fullName.toLowerCase()
  if (
    text
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((word) => name.includes(word))
  )
    return true
  return isPhone(text) && digitsOf(customer.phone ?? '').includes(digitsOf(text))
}

const isPhone = (text: string) => /^[\d\s-]+$/.test(text) && digitsOf(text).length > 1

/**
 * The server looks for the whole text in the first name, or in the last name, so "first last"
 * finds nobody there. It gets the longest word, and the others are looked for here.
 */
async function searchServer(text: string): Promise<Customer[]> {
  if (isPhone(text)) {
    return (await customersApi.page(digitsOf(text), { page: 1, pageSize: SHOWN })).items
  }
  const words = text.split(/\s+/)
  if (words.length === 1) {
    return (await customersApi.page(text, { page: 1, pageSize: SHOWN })).items
  }
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a))
  const { items } = await customersApi.page(longest, { page: 1, pageSize: MAX_PAGE_SIZE })
  return items.filter((customer) => matchesCustomer(customer, text)).slice(0, SHOWN)
}

async function loadList(): Promise<Customer[] | null> {
  const first = await customersApi.page(undefined, { page: 1, pageSize: MAX_PAGE_SIZE })
  if (first.total > KEEP_AT_MOST) return null
  return first.total > first.items.length ? customersApi.list() : first.items
}

/** The list for the time offline; null in a shop that is too big, undefined until it is there. */
export function useCustomerList() {
  const online = useNetworkStore((state) => state.online)
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: loadList,
    enabled: online,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data
}

export interface CustomerSearch {
  customers: Customer[]
  /** 'list' = from what was loaded when the till opened; points may be older. */
  source: 'server' | 'list' | 'none'
  isAsking: boolean
  isError: boolean
}

export function useCustomerSearch(text: string): CustomerSearch {
  const online = useNetworkStore((state) => state.online)
  const list = useCustomerList()
  const term = text.trim()
  const settled = useDebouncedValue(term, 300)
  const wanted = online && term.length >= 2
  const server = useQuery({
    queryKey: [...LIST_KEY, 'search', settled],
    queryFn: () => searchServer(settled),
    enabled: wanted && settled === term,
    staleTime: 0,
    retry: false,
  })

  const here = list?.filter((customer) => !term || matchesCustomer(customer, term)).slice(0, SHOWN)
  const fromList = {
    customers: here ?? [],
    source: here ? ('list' as const) : ('none' as const),
    isAsking: false,
    isError: false,
  }
  if (!wanted) return fromList
  const found = settled === term ? server.data : undefined
  if (found) return { customers: found, source: 'server', isAsking: false, isError: false }
  if (server.isError && settled === term) return { ...fromList, isError: true }
  return { ...fromList, isAsking: true }
}

/**
 * The customer on the bill with their points, asked for again when they are chosen: the points
 * may have been used elsewhere. Undefined for a walk-in, and until something is known.
 */
export function useCartCustomer(): Customer | undefined {
  const id = useCartStore((state) => state.customerId)
  const online = useNetworkStore((state) => state.online)
  const { data } = useQuery({
    queryKey: oneKey(id),
    queryFn: () => api.get<Customer>(`/customers/${id}`).then((r) => r.data),
    enabled: id !== null && online,
    retry: false,
  })
  return data
}

/** Puts a customer on the bill. What the list says about them counts until the server answers. */
export function useChooseCustomer() {
  const queryClient = useQueryClient()
  return (customer: Customer | null) => {
    if (customer) {
      // Dated long ago, so that it is asked for again.
      queryClient.setQueryData(oneKey(customer.id), customer, { updatedAt: 1 })
      queryClient.setQueryData<Customer[] | null>(LIST_KEY, (list) =>
        list && !list.some((other) => other.id === customer.id) ? [customer, ...list] : list,
      )
    }
    useCartStore.getState().setCustomer(customer?.id ?? null, customer?.fullName)
  }
}
