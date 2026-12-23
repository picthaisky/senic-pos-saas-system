import { ArrowLeft, CircleUserRound, Search, UserPlus } from 'lucide-react'
import { type FormEvent, type RefObject, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Input, Modal, Spinner } from '@/components/ui'
import { useCreateCustomer } from '@/features/customers/api'
import type { Customer } from '@/features/customers/types'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { useNetworkStore } from '@/stores/network'
import { useCartStore } from '../cart-store'
import { useChooseCustomer, useCustomerSearch } from '../customers'
import { hasMouse, useTillUi } from '../till-ui'

const close = () => useTillUi.setState({ choosingCustomer: false })

/** Chooses who the bill is for: search, a new customer, or nobody in particular. */
export function CustomerPicker() {
  const { t } = useTranslation()
  const open = useTillUi((state) => state.choosingCustomer)
  const search = useRef<HTMLInputElement>(null)
  return (
    <Modal
      open={open}
      onClose={close}
      title={t('pos.bill.chooseCustomer')}
      phone="full"
      initialFocus={hasMouse() ? search : undefined}
    >
      {/* Opened again, it starts with an empty search. */}
      {open && <PickerBody searchRef={search} />}
    </Modal>
  )
}

function PickerBody({ searchRef }: { searchRef: RefObject<HTMLInputElement | null> }) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const chosenId = useCartStore((state) => state.customerId)
  const choose = useChooseCustomer()
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const { customers, source, isAsking, isError } = useCustomerSearch(text)
  const query = text.trim()

  function pick(customer: Customer | null) {
    choose(customer)
    close()
  }

  if (adding) return <NewCustomer onDone={pick} onBack={() => setAdding(false)} />

  const message = isAsking
    ? null
    : isError
      ? t('pos.customers.failed')
      : source === 'none'
        ? t(online ? 'pos.customers.typeMore' : 'pos.customers.offlineNone')
        : customers.length === 0 && query
          ? t('pos.customers.none', { query })
          : !online
            ? t('pos.customers.offlineList')
            : null

  return (
    <div className="flex min-h-80 flex-col gap-3">
      <div
        ref={(box) => {
          searchRef.current = box?.querySelector('input') ?? null
        }}
      >
        <Input
          label={t('pos.customers.search')}
          labelHidden
          placeholder={t('pos.customers.search')}
          inputMode="search"
          autoComplete="off"
          leading={<Search className="size-5" />}
          trailing={isAsking ? <Spinner className="mr-3 text-primary" /> : undefined}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {!query && (
          <li>
            <PersonButton
              name={t('pos.walkIn')}
              chosen={chosenId === null}
              onClick={() => pick(null)}
            />
          </li>
        )}
        {customers.map((customer) => (
          <li key={customer.id}>
            <PersonButton
              name={customer.fullName}
              detail={lastDigits(customer)}
              points={customer.loyaltyPoints}
              chosen={customer.id === chosenId}
              onClick={() => pick(customer)}
            />
          </li>
        ))}
      </ul>
      <p role="status" className="text-sm text-muted">
        {message}
      </p>
      <Button
        variant="secondary"
        className="mt-auto self-start"
        // The server gives a customer their id.
        disabled={!online}
        onClick={() => setAdding(true)}
      >
        <UserPlus className="size-5" aria-hidden="true" />
        {t('customers.addCustomer')}
      </Button>
    </div>
  )
}

/** Enough to tell two people of one name apart, on a screen the next customer can see too. */
const lastDigits = ({ phone }: Customer) => phone?.replace(/\D/g, '').slice(-4) || undefined

interface PersonButtonProps {
  name: string
  detail?: string
  points?: number
  chosen: boolean
  onClick: () => void
}

function PersonButton({ name, detail, points, chosen, onClick }: PersonButtonProps) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-current={chosen || undefined}
      onClick={onClick}
      className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-hover aria-[current]:bg-primary-soft"
    >
      <CircleUserRound className="size-6 shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium wrap-anywhere">{name}</span>
        {detail && (
          <span className="block text-xs text-muted tabular-nums">
            {t('pos.customers.phoneEnding', { digits: detail })}
          </span>
        )}
      </span>
      {!!points && (
        <span className="shrink-0 text-sm text-muted tabular-nums">
          {t('pos.customers.points', { points: formatNumber(points) })}
        </span>
      )}
    </button>
  )
}

interface NewCustomerProps {
  onDone: (customer: Customer) => void
  onBack: () => void
}

/** Only what a counter has time for; the rest can be filled in on the customers page. */
function NewCustomer({ onDone, onBack }: NewCustomerProps) {
  const { t } = useTranslation()
  const create = useCreateCustomer()
  const [values, setValues] = useState({ firstName: '', lastName: '', phone: '' })
  const [checked, setChecked] = useState(false)
  const phone = values.phone.replace(/[\s-]/g, '')
  const errors = {
    firstName: values.firstName.trim() ? undefined : t('validation.required'),
    phone: /^(\d{10})?$/.test(phone) ? undefined : t('validation.phone'),
  }

  function save(event: FormEvent) {
    event.preventDefault()
    setChecked(true)
    if (errors.firstName || errors.phone || create.isPending) return
    create.mutate(
      {
        firstName: values.firstName.trim(),
        lastName: values.lastName.trim(),
        email: null,
        phone: phone || null,
      },
      { onSuccess: onDone },
    )
  }

  const field = (name: keyof typeof values) => ({
    autoComplete: 'off',
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues((current) => ({ ...current, [name]: event.target.value })),
  })

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4">
      <Input
        label={t('customers.firstName')}
        // The button that opened this form is gone, and the focus with it.
        autoFocus
        error={checked ? errors.firstName : undefined}
        {...field('firstName')}
      />
      <Input label={t('customers.lastName')} {...field('lastName')} />
      <Input
        label={t('customers.phone')}
        type="tel"
        inputMode="numeric"
        placeholder="0812345678"
        error={checked ? errors.phone : undefined}
        {...field('phone')}
      />
      {create.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(create.error, t('common.error'))}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-5" aria-hidden="true" />
          {t('pos.customers.back')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}
