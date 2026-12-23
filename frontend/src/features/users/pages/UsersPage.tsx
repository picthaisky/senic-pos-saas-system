import { KeyRound, Pencil, UserCheck, UserPlus, UserX } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Button,
  Card,
  type Column,
  ConfirmDialog,
  DataTable,
  PageHeader,
} from '@/components/ui'
import { FormError } from '@/features/reports/shared/FormError'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import { errorMessage } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { toast } from '@/stores/toast'
import { useUpdateUser, useUsers } from '../api'
import { ResetPasswordModal } from '../components/ResetPasswordModal'
import { UserFormModal } from '../components/UserFormModal'
import type { ManagedUser } from '../types'

export function UsersPage() {
  const { t } = useTranslation()
  const currentUserId = useAuthStore((state) => state.user?.id)
  const users = useUsers()
  const update = useUpdateUser()
  // `null` = adding a new user; `undefined` = the form is closed.
  const [editing, setEditing] = useState<ManagedUser | null | undefined>(undefined)
  const [resetting, setResetting] = useState<ManagedUser | null>(null)
  const [deactivating, setDeactivating] = useState<ManagedUser | null>(null)

  function setActive(user: ManagedUser, isActive: boolean) {
    update.mutate(
      { id: user.id, changes: { isActive } },
      {
        onSuccess: () => {
          toast.success(t(isActive ? 'users.activated' : 'users.deactivated', { name: user.name }))
          setDeactivating(null)
        },
        // Turning someone off is asked in a dialog, which then shows the reason itself: a toast
        // would lie behind it.
        onError: (error) => {
          if (isActive) toast.error(errorMessage(error, t('common.error')))
        },
      },
    )
  }

  function closeQuestion() {
    if (update.isPending) return
    update.reset()
    setDeactivating(null)
  }

  const columns: Column<ManagedUser>[] = [
    {
      key: 'name',
      header: t('users.name'),
      cell: (user) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium [overflow-wrap:anywhere]">{user.name}</span>
          {user.id === currentUserId && (
            <Badge tone="primary" icon={null}>
              {t('users.you')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'email',
      header: t('users.email'),
      card: 'subtitle',
      cell: (user) => <span className="[overflow-wrap:anywhere]">{user.email}</span>,
    },
    { key: 'role', header: t('users.role'), cell: (user) => t(`roles.${user.role}`) },
    {
      key: 'status',
      header: t('users.status'),
      card: 'badge',
      cell: (user) =>
        user.isActive ? (
          <Badge tone="success">{t('users.active')}</Badge>
        ) : (
          <Badge>{t('users.inactive')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      card: 'actions',
      align: 'right',
      cell: (user) => {
        const isSelf = user.id === currentUserId
        return (
          <div className="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('users.editNamed', { name: user.name })}
              title={t('users.editUser')}
              onClick={() => setEditing(user)}
            >
              <Pencil className="size-4" />
            </Button>
            {/* Your own password is changed from the user menu, where the current one is asked for. */}
            {!isSelf && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('users.resetPasswordNamed', { name: user.name })}
                title={t('users.resetPassword')}
                onClick={() => setResetting(user)}
              >
                <KeyRound className="size-4" />
              </Button>
            )}
            {!isSelf &&
              (user.isActive ? (
                <Button
                  variant="danger-ghost"
                  size="icon-sm"
                  aria-label={t('users.deactivateNamed', { name: user.name })}
                  title={t('users.deactivate')}
                  onClick={() => setDeactivating(user)}
                >
                  <UserX className="size-4" />
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('users.activateNamed', { name: user.name })}
                  title={t('users.activate')}
                  onClick={() => setActive(user, true)}
                >
                  <UserCheck className="size-4" />
                </Button>
              ))}
          </div>
        )
      },
    },
  ]

  return (
    <>
      <PageHeader
        title={t('nav.users')}
        actions={
          <Button onClick={() => setEditing(null)}>
            <UserPlus className="size-5" />
            {t('users.addUser')}
          </Button>
        }
      />

      <Card title={t('users.list')}>
        {users.data ? (
          <DataTable
            caption={t('users.list')}
            columns={columns}
            rows={users.data}
            rowKey={(user) => user.id}
            cards
          />
        ) : cannotLoad(users) ? (
          <LoadProblem query={users} />
        ) : (
          <Skeleton className="min-h-60" />
        )}
      </Card>

      {editing !== undefined && (
        <UserFormModal
          key={editing?.id ?? 'new'}
          user={editing}
          isSelf={!!editing && editing.id === currentUserId}
          onClose={() => setEditing(undefined)}
        />
      )}

      {resetting && (
        <ResetPasswordModal
          key={resetting.id}
          user={resetting}
          onClose={() => setResetting(null)}
        />
      )}

      <ConfirmDialog
        open={!!deactivating}
        title={t('users.deactivate')}
        confirmLabel={t('users.deactivate')}
        danger
        loading={update.isPending}
        onConfirm={() => deactivating && setActive(deactivating, false)}
        onCancel={closeQuestion}
      >
        <div className="flex flex-col gap-3">
          <p>{t('users.deactivateConfirm', { name: deactivating?.name })}</p>
          <FormError
            message={update.isError ? errorMessage(update.error, t('common.error')) : null}
          />
        </div>
      </ConfirmDialog>
    </>
  )
}
