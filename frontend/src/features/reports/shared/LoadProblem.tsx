import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Button, ErrorState } from '@/components/ui'
import { errorMessage, getStatus, isNetworkError } from '@/lib/api'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'

interface LoadProblemProps {
  query: Pick<UseQueryResult, 'error' | 'fetchStatus' | 'refetch'>
  /** For a page that has to ask for more than this one thing again. */
  onRetry?: () => void
}

/**
 * In place of a block whose data did not come (see `cannotLoad`): why, and what can be done. A
 * seller without a network is told that the till still works, because it does.
 */
export function LoadProblem({ query, onRetry = () => void query.refetch() }: LoadProblemProps) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const maySell = useAuthStore(
    ({ user }) => hasAnyRole(user, ['Admin', 'Owner', 'Cashier']) && !user?.isSupport,
  )

  if (!online || query.fetchStatus === 'paused') {
    return maySell ? (
      <ErrorState
        message={t('states.offlineSeller')}
        action={
          <Link
            to="/pos"
            className="inline-flex h-11 items-center rounded-lg border border-border-strong bg-surface px-4 font-medium text-fg hover:bg-surface-hover"
          >
            {t('states.goToTill')}
          </Link>
        }
      />
    ) : (
      <ErrorState message={t('states.offline')} />
    )
  }

  // What the server refuses (a period that is too long) it refuses again: no "try again" then.
  const status = getStatus(query.error)
  const refused = status !== undefined && status >= 400 && status < 500
  return (
    <ErrorState
      message={
        isNetworkError(query.error)
          ? t('common.loadFailed')
          : errorMessage(query.error, t('common.loadFailed'))
      }
      action={
        !refused && (
          <Button variant="secondary" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )
      }
    />
  )
}
