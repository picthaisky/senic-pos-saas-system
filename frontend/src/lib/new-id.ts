/**
 * A new random id (UUID version 4), e.g. for the id a sale is sent with.
 *
 * `crypto.randomUUID` exists only on pages served over HTTPS or from localhost. A shop that
 * opens the app by the server's address on its own network (http://192.168.x.x) does not have
 * it, and the till must still work there. `crypto.getRandomValues` exists everywhere and is
 * just as random.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant 1
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
