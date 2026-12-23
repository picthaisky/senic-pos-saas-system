import { useCartCustomer } from './customers'
import { useCheckout } from './useCheckout'

/** The bill in the cart, priced with the points of the customer on it. */
export function useBill() {
  const customer = useCartCustomer()
  return { ...useCheckout(customer), customer }
}
