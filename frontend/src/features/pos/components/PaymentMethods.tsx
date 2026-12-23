import {
  Banknote,
  CircleCheck,
  CreditCard,
  Info,
  Landmark,
  type LucideIcon,
  QrCode,
} from 'lucide-react'
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { useCartStore } from '../cart-store'
import type { PaymentMethod } from '../types'

/** Most used first. */
const METHODS: [PaymentMethod, LucideIcon][] = [
  ['Cash', Banknote],
  ['QRCode', QrCode],
  ['BankTransfer', Landmark],
  ['CreditCard', CreditCard],
  ['DebitCard', CreditCard],
]

const NOTES = {
  Cash: null,
  QRCode: 'pos.pay.note.QRCode',
  BankTransfer: 'pos.pay.note.BankTransfer',
  CreditCard: 'pos.pay.note.card',
  DebitCard: 'pos.pay.note.card',
} as const

interface PaymentMethodsProps {
  /** The tile that is chosen. */
  chosenRef: Ref<HTMLInputElement>
  disabled: boolean
}

export function PaymentMethods({ chosenRef, disabled }: PaymentMethodsProps) {
  const { t } = useTranslation()
  const chosen = useCartStore((state) => state.paymentMethod)
  const choose = useCartStore((state) => state.setPaymentMethod)
  const note = NOTES[chosen]

  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">{t('pos.paymentMethod')}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {METHODS.map(([method, Icon]) => (
          <label
            key={method}
            className={cn(
              'flex min-h-16 cursor-pointer items-center gap-2.5 rounded-tile border px-3 text-sm font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus',
              method === chosen
                ? 'border-primary bg-primary-soft text-primary-strong ring-1 ring-primary'
                : 'border-border-strong bg-surface hover:bg-surface-hover',
            )}
          >
            <input
              ref={method === chosen ? chosenRef : undefined}
              type="radio"
              name="payment-method"
              value={method}
              checked={method === chosen}
              onChange={() => choose(method)}
              className="sr-only"
            />
            <Icon className="size-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">{t(`payment.${method}`)}</span>
            {method === chosen && <CircleCheck className="size-5 shrink-0" aria-hidden="true" />}
          </label>
        ))}
      </div>
      <p role="status" className="flex gap-2 text-sm text-muted">
        {note && (
          <>
            <Info className="mt-3 size-4 shrink-0" aria-hidden="true" />
            <span className="mt-2.5">{t(note)}</span>
          </>
        )}
      </p>
    </fieldset>
  )
}
