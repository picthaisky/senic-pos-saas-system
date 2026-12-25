import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Badge,
  Card,
  type Column,
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  Select,
} from '@/components/ui'
import { pagingOf, useAddress } from '@/features/reports/shared/address'
import { cannotLoad } from '@/features/reports/shared/load'
import { LoadProblem } from '@/features/reports/shared/LoadProblem'
import { Skeleton } from '@/features/reports/shared/Skeleton'
import i18n from '@/i18n'
import { cn } from '@/lib/cn'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { refusalName } from '@/features/pos/offline/refusal-name'
import {
  AUDIT_ENTITY_TYPES,
  type AuditEntityType,
  type AuditEntry,
  type AuditValue,
  useAuditLog,
} from '../api'

const actionTone = { Created: 'success', Updated: 'primary', Deleted: 'danger' } as const

/** The API hides secret values (a password) behind this marker: only the fact of the change is shown. */
const HIDDEN = '***'

/** A time as the API writes it, e.g. 2031-03-01T17:00:00Z. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** A translation when there is one, otherwise the raw name, so an unknown field is still shown. */
function translated(key: string, fallback: string): string {
  return i18n.exists(key) ? i18n.t(key as 'audit.fields.name') : fallback
}

/** A field's name. A few mean something else on one kind of record: a plan's status is not a bill's. */
function fieldName(entityType: AuditEntityType, field: string): string {
  return translated(
    `audit.fieldsOf.${entityType}.${field}`,
    translated(`audit.fields.${field}`, field),
  )
}

/**
 * A plan's status, limits and features in words. The API records limits and features as the
 * JSON the provider sent. Undefined for any other field, or a value that cannot be read.
 */
function formatPlanValue(field: string, value: string): string | undefined {
  if (field === 'status') return translated(`subscription.statuses.${value}`, value)
  if (field !== 'limits' && field !== 'features') return undefined

  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  if (field === 'features' && Array.isArray(parsed)) {
    if (parsed.length === 0) return '–'
    return parsed
      .map((key) => translated(`subscription.featureNames.${String(key)}`, String(key)))
      .join(', ')
  }
  if (
    field === 'limits' &&
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed)
  ) {
    const limits = Object.entries(parsed as Record<string, number>)
    if (limits.length === 0) return '–'
    return limits
      .map(
        ([key, limit]) =>
          `${translated(`subscription.limitNames.${key}`, key)} ${limit < 0 ? i18n.t('audit.noLimit') : formatNumber(limit)}`,
      )
      .join(', ')
  }
  return undefined
}

function formatValue(entityType: AuditEntityType, field: string, value: AuditValue): string {
  if (value === null || value === '') return '–'
  if (Array.isArray(value)) {
    return value
      .map((line) => `${line.name} × ${line.quantity} (${formatCurrency(line.unitPrice)})`)
      .join(', ')
  }
  if (typeof value === 'boolean') return i18n.t(value ? 'audit.yes' : 'audit.no')
  if (typeof value === 'number') return formatNumber(value)
  if (entityType === 'TenantEntitlement') {
    const plan = formatPlanValue(field, value)
    if (plan !== undefined) return plan
  }
  if (entityType === 'OfflineSale') {
    if (field === 'paymentMethod') return translated(`payment.${value}`, value)
    if (field === 'refusalCode') return refusalName(value)
    // Words of a person, which may happen to be those of a status.
    if (field === 'reason' || field === 'soldBy') return value
  }
  if (ISO_TIME.test(value)) return formatDateTime(value)
  // Enum values such as a role or a bill status.
  return translated(`audit.values.${value}`, value)
}

function Changes({ entry }: { entry: AuditEntry }) {
  // A bill that was thrown away is nowhere else: all that is known of it is shown.
  if (entry.entityType === 'OfflineSale') {
    return (
      <ul className="flex flex-col gap-0.5">
        {Object.entries(entry.changes).map(([field, change]) => (
          <li key={field} className="[overflow-wrap:anywhere]">
            <span className="text-muted">{fieldName(entry.entityType, field)}</span>{' '}
            {formatValue(entry.entityType, field, change.old ?? change.new)}
          </li>
        ))}
      </ul>
    )
  }
  // For a new or deleted record the name says it all; the field list would only be noise.
  // Except a recovery link or a support session: why it was asked for is what the shop needs to know.
  if (
    entry.action !== 'Updated' &&
    entry.entityType !== 'OwnerRecovery' &&
    entry.entityType !== 'SupportSession'
  )
    return <span className="text-muted">–</span>
  return (
    <ul className="flex flex-col gap-0.5">
      {Object.entries(entry.changes).map(([field, change]) => (
        <li key={field} className="flex flex-wrap items-center gap-x-1.5">
          <span className="text-muted">{fieldName(entry.entityType, field)}</span>
          {change.new !== HIDDEN && change.old !== HIDDEN && (
            <>
              <span>{formatValue(entry.entityType, field, change.old)}</span>
              <ArrowRight className="size-3.5 text-muted" aria-label={i18n.t('audit.changedTo')} />
              <span className="font-medium">
                {formatValue(entry.entityType, field, change.new)}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export function AuditPage() {
  const { t } = useTranslation()
  const address = useAddress()
  const entityType = AUDIT_ENTITY_TYPES.find((type) => type === address.params.get('type'))
  const { page, pageSize, onPageChange, onPageSizeChange } = pagingOf(address, 25)
  const audit = useAuditLog({ entityType, page: page + 1, pageSize })
  const rows = audit.data?.items ?? []
  const total = audit.data?.total ?? 0

  const columns: Column<AuditEntry>[] = [
    {
      key: 'time',
      header: t('audit.time'),
      card: 'subtitle',
      cell: (entry) => <span className="whitespace-nowrap">{formatDateTime(entry.createdAt)}</span>,
    },
    {
      key: 'user',
      header: t('audit.user'),
      cell: (entry) =>
        // The provider changed the shop's plan or registered details; who there is not shown.
        entry.byPlatform
          ? t('audit.byPlatform')
          : (entry.userName ?? <span className="text-muted">{t('common.unknownUser')}</span>),
    },
    {
      key: 'action',
      header: t('audit.action'),
      card: 'amount',
      cell: (entry) => (
        <Badge tone={actionTone[entry.action]}>{t(`audit.actions.${entry.action}`)}</Badge>
      ),
    },
    {
      key: 'entity',
      header: t('audit.entity'),
      card: 'title',
      cell: (entry) => (
        <span className="flex flex-col">
          <span className="font-medium [overflow-wrap:anywhere]">{entry.entityLabel}</span>
          <span className="text-xs font-normal text-muted">
            {t(`audit.types.${entry.entityType}`)}
          </span>
        </span>
      ),
    },
    { key: 'changes', header: t('audit.changes'), cell: (entry) => <Changes entry={entry} /> },
  ]

  return (
    <>
      <PageHeader title={t('nav.audit')} />

      <Card>
        <div className="mb-4 md:max-w-xs">
          <Select
            label={t('audit.filterType')}
            compact
            value={entityType ?? ''}
            onChange={(event) => address.change({ type: event.target.value || null, page: null })}
          >
            <option value="">{t('audit.allTypes')}</option>
            {AUDIT_ENTITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`audit.types.${type}`)}
              </option>
            ))}
          </Select>
        </div>

        {audit.data ? (
          <div className={cn('transition-opacity', audit.isPlaceholderData && 'opacity-60')}>
            {rows.length === 0 ? (
              <EmptyState title={t('audit.empty')} />
            ) : (
              <DataTable
                caption={t('nav.audit')}
                columns={columns}
                rows={rows}
                rowKey={(entry) => entry.id}
                cards
              />
            )}
            {total > 0 && (
              <Pagination
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={onPageChange}
                onPageSizeChange={onPageSizeChange}
              />
            )}
          </div>
        ) : cannotLoad(audit) ? (
          <LoadProblem query={audit} />
        ) : (
          <Skeleton className="min-h-80" />
        )}
      </Card>
    </>
  )
}
