import { ScanBarcode, X } from 'lucide-react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Input, Spinner } from '@/components/ui'
import type { InventoryItem } from '@/features/inventory/types'
import { useCatalog } from '../offline/catalog'
import { addProduct, digitsFromThaiLayout } from '../products'
import { SCAN_FIELD } from '../scan/scan-capture'
import { enqueueScan } from '../scan/scan-list'
import { focusSearch, hasMouse } from '../till-ui'
import { useProductSearch } from '../useProductSearch'

const hasCode = (item: InventoryItem, code: string) =>
  item.barcode === code || item.sku.toLowerCase() === code.toLowerCase()

/** What a barcode or an SKU looks like, also one scanned with the Thai keyboard layout on. */
const looksLikeCode = (text: string) =>
  /^[\w./+-]+$/.test(text) || digitsFromThaiLayout(text) !== null

interface SearchBoxProps {
  text: string
  onText: (text: string) => void
}

/**
 * The one box of the till: a scanner types into it, and people type a name, an SKU or a code.
 * What is typed narrows the products at once. Enter adds an item only when the text is exactly
 * its barcode or SKU: the first of some matches could be the wrong one.
 */
export function SearchBox({ text, onText }: SearchBoxProps) {
  const { t } = useTranslation()
  const search = useProductSearch(text)

  function onEnter(event: FormEvent) {
    event.preventDefault()
    const typed = text.trim()
    if (!typed) return
    const code = digitsFromThaiLayout(typed) ?? typed
    const isHere = useCatalog.getState().items.some((item) => hasCode(item, code))
    // An SKU this device has not heard of: only the search of the server knows it.
    const isNew = search.source === 'server' && search.items.filter((i) => hasCode(i, code))
    if (isNew && isNew.length === 1) {
      void addProduct(isNew[0], 'server')
    } else if (isHere || (search.items.length === 0 && looksLikeCode(typed))) {
      // Looked up and added, or a notice says that there is no such code.
      enqueueScan(typed)
    } else {
      // A name: the matches stay, and the next thing typed replaces it.
      focusSearch()
      return
    }
    onText('')
  }

  return (
    <form role="search" onSubmit={onEnter} className="min-w-0 flex-1">
      <Input
        label={t('pos.grid.scanOrSearch')}
        labelHidden
        placeholder={t('pos.grid.placeholder')}
        aria-keyshortcuts="F2"
        title="F2"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus={hasMouse()}
        value={text}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onText('')
        }}
        leading={<ScanBarcode className="size-5" />}
        trailing={
          text && (
            <>
              {search.isAsking && <Spinner className="text-primary" />}
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('pos.grid.clearSearch')}
                onClick={() => {
                  onText('')
                  focusSearch()
                }}
              >
                <X className="size-5" aria-hidden="true" />
              </Button>
            </>
          )
        }
        {...SCAN_FIELD}
      />
    </form>
  )
}
