import i18n from '@/i18n'

/** Why a bill was refused, in a few words, for a list where the values of the full sentence are gone. */
export function refusalName(code: string): string {
  const key = `offline.refusals.${code}`
  return i18n.exists(key) ? i18n.t(key as 'offline.refusals.item_not_found') : code
}
