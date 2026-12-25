import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from '@/lib/zod'
import { Button, Input, Modal } from '@/components/ui'
import { FormError } from '@/features/reports/shared/FormError'
import { errorMessage, getStatus } from '@/lib/api'
import { toast } from '@/stores/toast'
import { useCreateCustomer, useUpdateCustomer } from '../api'
import type { Customer } from '../types'

interface CustomerFormModalProps {
  /** The customer to edit, or null for a new one. */
  customer: Customer | null
  onClose: () => void
}

/** A customer's contact details. Points are changed from the detail, not here. */
export function CustomerFormModal({ customer, onClose }: CustomerFormModalProps) {
  const { t } = useTranslation()
  const create = useCreateCustomer()
  const update = useUpdateCustomer()
  const formId = useId()

  const schema = useMemo(
    () =>
      z.object({
        firstName: z.string().trim().min(1, t('validation.required')).max(100),
        lastName: z.string().trim().max(100),
        email: z.union([z.literal(''), z.email(t('validation.email'))]),
        phone: z.union([z.literal(''), z.string().regex(/^\d{10}$/, t('validation.phone'))]),
        address: z.string().trim().max(500),
      }),
    [t],
  )

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      firstName: customer?.firstName ?? '',
      lastName: customer?.lastName ?? '',
      email: customer?.email ?? '',
      phone: customer?.phone ?? '',
      address: customer?.address ?? '',
    },
  })

  const onSubmit = handleSubmit(({ address, ...values }) => {
    if (!customer) {
      create.mutate(
        { ...values, email: values.email || null, phone: values.phone || null },
        {
          onSuccess: () => {
            toast.success(t('customers.created'))
            onClose()
          },
        },
      )
      return
    }
    // Every field is sent: the API leaves out what is null, and clears what is an empty string.
    update.mutate(
      { id: customer.id, changes: { ...values, address } },
      {
        onSuccess: () => {
          toast.success(t('customers.saved'))
          onClose()
        },
        onError: (error) => {
          if (getStatus(error) === 409) setError('email', { message: t('customers.emailTaken') })
        },
      },
    )
  })

  const sending = create.isPending || update.isPending
  const problem = create.error ?? update.error
  // The taken email is said under its field.
  const failed = problem !== null && !(customer && getStatus(problem) === 409)

  return (
    <Modal
      open
      onClose={onClose}
      locked={sending}
      title={t(customer ? 'customers.editCustomer' : 'customers.addCustomer')}
      footer={
        <>
          <FormError message={failed ? errorMessage(problem, t('common.error')) : null} />
          <Button variant="secondary" disabled={sending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={sending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Input
          label={t('customers.firstName')}
          autoComplete="off"
          error={errors.firstName?.message}
          {...register('firstName')}
        />
        <Input
          label={t('customers.lastName')}
          autoComplete="off"
          error={errors.lastName?.message}
          {...register('lastName')}
        />
        <Input
          label={t('customers.phone')}
          type="tel"
          inputMode="numeric"
          autoComplete="off"
          placeholder="0812345678"
          error={errors.phone?.message}
          {...register('phone')}
        />
        <Input
          label={t('customers.email')}
          type="email"
          autoComplete="off"
          placeholder="name@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        {customer && (
          <Input
            label={t('customers.address')}
            autoComplete="off"
            error={errors.address?.message}
            {...register('address')}
          />
        )}
      </form>
    </Modal>
  )
}
