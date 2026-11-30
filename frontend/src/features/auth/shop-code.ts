// What people type to say which shop they are signing in to: its shop code, or its tenant id.
// It rarely changes on a device, so the last one that worked is kept. The key is from when only
// the tenant id was accepted: what devices already keep there still signs in.
const SHOP_KEY = 'senic.tenantId'

export function rememberedShop(): string {
  try {
    return localStorage.getItem(SHOP_KEY) ?? ''
  } catch {
    return ''
  }
}

export function rememberShop(shop: string) {
  try {
    localStorage.setItem(SHOP_KEY, shop)
  } catch {
    // Storage is full or blocked: the next sign-in simply asks for it again.
  }
}
