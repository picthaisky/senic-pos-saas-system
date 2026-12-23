import { useCartStore } from './cart-store'
import { useTillStore } from './till-store'

/**
 * True while reloading the page would get in the way of a sale: something is in the cart, or a
 * bill or its result is on screen.
 */
export function useSaleInProgress(): boolean {
  const hasLines = useCartStore((state) => state.lines.length > 0 || state.restoring)
  const isOpen = useTillStore((state) => state.phase !== 'selling')
  return hasLines || isOpen
}
