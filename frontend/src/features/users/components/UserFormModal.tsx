import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from '@/lib/zod'
import { Button, Input, Modal, Select } from '@/components/ui'
import { FormError } from '@/features/reports/shared/FormError'
import { errorMessage, getProblem } from '@/lib/api'
import { ROLES, useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'
import { useCreateUser, useUpdateUser } from '../api'
import { type ManagedUser, MAX_PASSWORD_LENGTH, MIN_NEW_PASSWORD_LENGTH } from '../types'

interface UserFormModalProps {
  /** The user to edit, or null to add a new one. */
  user: ManagedUser | null
  /** True when `user` is the person signed in: they may rename themselves but not change role. */
  isSelf: boolean
  onClose: () => void
}

const isEmailTaken = (error: unknown) => getProblem(error)?.code === 'user_email_taken'

/** Mount it only while open (with a `key` per user) so the form starts from fresh values. */
export function UserFormModal({ user, isSelf, onClose }: UserFormModalProps) {
  const { t } = useTranslation()
  const formId = useId()
  const create = useCreateUser()
  const update = useUpdateUser()
  const editing = !!user
  // Only an Admin may make someone an Admin (the API refuses it to an Owner). An Admin being
  // edited keeps the option, so the form shows the role they have.
  const actingRole = useAuthStore((state) => state.user?.role)
  const roles = ROLES.filter(
    (role) => role !== 'Admin' || actingRole === 'Admin' || user?.role === 'Admin',
  )

  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t('validation.required')),
        // Email and password are only asked for (and only sent) when adding a user.
        email: editing ? z.string() : z.email(t('validation.email')),
        password: editing
          ? z.string()
          : z
              .string()
              .min(MIN_NEW_PASSWORD_LENGTH, t('validation.passwordMin'))
              .max(MAX_PASSWORD_LENGTH, t('validation.passwordMax')),
        role: z.enum(ROLES),
      }),
    [t, editing],
  )

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: user?.name ?? '',
      email: user?.email ?? '',
      password: '',
      role: user?.role ?? 'Cashier',
    },
  })

  const onSubmit = handleSubmit((values) => {
    const onSuccess = () => {
      toast.success(t('users.saved'))
      onClose()
    }
    if (user) {
      update.mutate(
        { id: user.id, changes: { name: values.name, role: isSelf ? undefined : values.role } },
        { onSuccess },
      )
    } else {
      create.mutate(
        { ...values, email: values.email.trim() },
        {
          onSuccess,
          onError: (error) => {
            if (isEmailTaken(error)) setError('email', { message: t('users.emailTaken') })
          },
        },
      )
    }
  })

  const sending = create.isPending || update.isPending
  const problem = create.error ?? update.error
  // The taken email is said under its field.
  const failed = problem !== null && !isEmailTaken(problem)

  return (
    <Modal
      open
      onClose={onClose}
      locked={sending}
      title={user ? t('users.editUser') : t('users.addUser')}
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
          label={t('users.name')}
          autoComplete="off"
          error={errors.name?.message}
          {...register('name')}
        />
        <Input
          label={t('users.email')}
          type="email"
          autoComplete="off"
          disabled={editing}
          error={errors.email?.message}
          {...register('email')}
        />
        <Select
          label={t('users.role')}
          disabled={isSelf}
          hint={isSelf ? t('users.ownRoleHint') : t('users.roleHint')}
          error={errors.role?.message}
          {...register('role')}
        >
          {roles.map((role) => (
            <option key={role} value={role}>
              {t(`roles.${role}`)}
            </option>
          ))}
        </Select>
        {!editing && (
          <Input
            label={t('users.initialPassword')}
            type="password"
            autoComplete="new-password"
            hint={t('users.initialPasswordHint')}
            error={errors.password?.message}
            {...register('password')}
          />
        )}
      </form>
    </Modal>
  )
}
