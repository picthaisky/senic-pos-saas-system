import { useTranslation } from 'react-i18next'
import { Link, Outlet } from 'react-router'
import type { NavItem } from '@/app/navigation'
import { LazyLockedIllustration } from '@/components/illustrations/lazy'
import { Card, EmptyState, PageHeader } from '@/components/ui'
import { type FeatureKey, useFeature } from '@/features/subscription/api'

/** A page that belongs to a feature of the plan: without it, the page says so. */
export function RequireFeature({
  feature,
  labelKey,
}: {
  feature: FeatureKey
  labelKey: NavItem['labelKey']
}) {
  const { t } = useTranslation()
  if (useFeature(feature)) return <Outlet />
  return (
    <>
      <PageHeader title={t(labelKey)} />
      <Card>
        <NotInPlan />
      </Card>
    </>
  )
}

/** For Admin and Owner: they are the ones who can do something about it. */
export function NotInPlan() {
  const { t } = useTranslation()
  return (
    <EmptyState
      title={t('plan.notIncluded')}
      illustration={<LazyLockedIllustration />}
      action={
        <Link
          to="/subscription"
          className="flex min-h-11 items-center font-medium text-primary hover:underline"
        >
          {t('plan.view')}
        </Link>
      }
    />
  )
}
