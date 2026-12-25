import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFeature } from '@/features/subscription/api'
import { env } from '@/lib/env'
import { disablePush, enablePush, getPushState, type PushState, syncPush } from '@/lib/push'
import { hasAnyRole, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { toast } from '@/stores/toast'

/** The roles the server sends push notifications to (stock alerts). */
const RECIPIENT_ROLES = ['Admin', 'Owner'] as const

/**
 * Turns push notifications on or off for this browser. `state` is null when there is nothing to
 * offer: to users who would receive nothing, and where push cannot work. It takes a supported
 * browser, a running service worker (a production build) and a server with push configured.
 * `locked`: only the shop's plan stands in the way.
 *
 * Keep it mounted for as long as someone is signed in: it also makes sure that a browser that is
 * already subscribed is registered to this user.
 */
export function usePushToggle() {
  const { t, i18n } = useTranslation()
  const user = useAuthStore((state) => state.user)
  const online = useNetworkStore((state) => state.online)
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)

  // A support session gets no alerts, and must not touch the subscription of the shop's user.
  const receives = hasAnyRole(user, RECIPIENT_ROLES) && !user?.isSupport && !env.useMocks
  // Without the feature in the shop's plan the server neither registers a browser nor sends.
  const included = useFeature('push_notifications')
  const eligible = receives && included
  const userId = user?.id

  useEffect(() => {
    if (!eligible || !online) return
    let cancelled = false
    void getPushState()
      .then(async (current) => {
        // Already subscribed on this browser: make sure it is registered to this user.
        if (current === 'on') await syncPush(i18n.language)
        if (!cancelled) setState(current)
      })
      .catch(() => {
        if (!cancelled) setState(null) // could not find out; show nothing rather than guess
      })
    return () => {
      cancelled = true
    }
  }, [eligible, online, userId, i18n.language])

  async function toggle() {
    if (state === 'blocked') {
      toast.info(t('push.blocked'))
      return
    }
    setBusy(true)
    try {
      if (state === 'on') {
        await disablePush()
        setState('off')
        toast.info(t('push.disabled'))
      } else {
        const next = await enablePush(i18n.language)
        setState(next)
        if (next === 'on') toast.success(t('push.enabled'))
        if (next === 'blocked') toast.info(t('push.blocked'))
      }
    } catch {
      toast.error(t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  const works = state === 'on' || state === 'off' || state === 'blocked'
  return {
    state: eligible && works ? state : null,
    locked: receives && !included && 'PushManager' in window,
    /** An iPhone or iPad has notifications only in the app on its home screen. */
    installFirst: eligible && state === 'install-first',
    busy,
    toggle,
  }
}
