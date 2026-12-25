import {
  ChevronDown,
  CloudUpload,
  Download,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  type LucideIcon,
  Menu,
  MonitorDown,
  Share,
  SquarePlus,
  ToggleRight,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMaySell } from '@/components/layout/shell'
import { Button, Modal } from '@/components/ui'
import { offlineDb } from '@/features/pos/offline/db'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { type GuideText, useGuideText } from './guide-text'
import guide from './guide.json'
import { type InstallPlace, installPlaceOf, leavesStorageBehind } from './place'

type Step = { icon?: string; text: GuideText; hint?: GuideText }
type Place = { heading?: GuideText; why?: GuideText; steps: string[] }
const places: Record<InstallPlace, Place> = guide.places
const steps: Record<string, Step> = guide.steps

const ICONS: Record<string, LucideIcon> = {
  share: Share,
  add: SquarePlus,
  toggle: ToggleRight,
  dots: EllipsisVertical,
  more: Ellipsis,
  menu: Menu,
  download: Download,
  computer: MonitorDown,
  leave: ExternalLink,
}

/** The kinds of device named under "another kind of device". */
const OTHERS = ['ios-safari', 'android-chrome', 'desktop-chromium'] as const

/** How to install the app on the device in hand. */
export function InstallDialog({ onClose }: { onClose: () => void }) {
  const text = useGuideText()
  const place = installPlaceOf(navigator)
  const online = useNetworkStore((state) => state.online)
  const waiting = useWaitingSales()
  if (waiting === null) return null // read in a moment; the steps must not flash before it

  return (
    <Modal
      open
      onClose={onClose}
      title={text(guide.texts.title)}
      // From the top of a phone: its own share panel rises from below and would cover a sheet.
      phone="full"
    >
      {waiting > 0 && leavesStorageBehind(place) ? (
        <SendFirst count={waiting} onClose={onClose} />
      ) : (
        <div className="flex flex-col gap-5">
          <p>{text(places[place].why ?? guide.texts.why)}</p>
          {!online && (
            <p role="status" className="rounded-tile bg-warning-soft px-3 py-2 text-sm">
              {text(guide.texts.offline)}
            </p>
          )}
          <Steps place={place} />
          <p className="text-sm text-muted">{text(guide.texts.installed)}</p>
          <details className="group border-t border-border pt-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-medium [&::-webkit-details-marker]:hidden">
              {text(guide.texts.others)}
              <ChevronDown
                className="size-5 shrink-0 text-muted group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <p className="pb-2 text-sm break-words">{text(guide.texts.othersFirst)}</p>
            {OTHERS.filter((other) => other !== place).map((other) => (
              <section key={other} className="py-3">
                <h3 className="mb-3 text-sm font-semibold">{text(places[other].heading!)}</h3>
                <Steps place={other} />
              </section>
            ))}
          </details>
        </div>
      )}
    </Modal>
  )
}

function Steps({ place }: { place: InstallPlace }) {
  const text = useGuideText()
  return (
    <ol className="flex flex-col gap-4">
      {places[place].steps.map((name, index) => {
        const step = steps[name]
        const Icon = step.icon && ICONS[step.icon]
        return (
          <li key={name} className="flex gap-3">
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-strong"
            >
              {index + 1}
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              {name === 'leaveLine' ? (
                <a
                  href={outsideLine()}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 font-medium text-primary-fg hover:bg-primary-strong"
                >
                  <ExternalLink className="size-5" aria-hidden="true" />
                  {text(step.text)}
                </a>
              ) : (
                <p className="flex items-start gap-2">
                  {Icon && (
                    <Icon className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
                  )}
                  {step.icon === 'app' && (
                    <img src="/pwa-64x64.png" alt="" className="size-6 shrink-0" />
                  )}
                  <span>{text(step.text)}</span>
                </p>
              )}
              {step.hint && <p className="mt-1 text-sm text-muted">{text(step.hint)}</p>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** This page, asking LINE to open it in the phone's browser. LINE knows it by this parameter. */
function outsideLine(): string {
  const url = new URL(window.location.href)
  url.hash = ''
  url.searchParams.set('openExternalBrowser', '1')
  return url.href
}

/** The app would open without them, and the shop would think that the sales are gone. */
function SendFirst({ count, onClose }: { count: number; onClose: () => void }) {
  const { t } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const signedIn = useAuthStore((state) => state.status === 'authenticated')
  // The list of waiting sales opens from the shell of somebody who sells. A Viewer has no such list
  // and cannot send a sale: a button would close the dialog and show nothing.
  const maySell = useMaySell()
  return (
    <div className="flex flex-col items-start gap-4">
      <div>
        <h3 className="mb-1 font-semibold">{t('install.waiting.title')}</h3>
        <p>
          {!signedIn
            ? t('install.waiting.signIn', { count })
            : maySell
              ? t('install.waiting.body', { count })
              : t('install.waiting.notSeller', { count })}
        </p>
      </div>
      {maySell && !online && <p className="text-sm text-muted">{t('offline.willSyncLater')}</p>}
      {maySell && (
        <Button
          onClick={() => {
            onClose()
            useOrderQueue.setState({ listOpen: true })
          }}
        >
          <CloudUpload className="size-5" aria-hidden="true" />
          {t('install.waiting.show')}
        </Button>
      )}
    </div>
  )
}

/** Those of the shop; before anyone has signed in, those of every shop. Null until it is known. */
function useWaitingSales(): number | null {
  const signedIn = useAuthStore((state) => state.status === 'authenticated')
  const ofTheShop = useOrderQueue((state) => state.orders.length)
  const [ofAll, setOfAll] = useState<number | null>(null)
  useEffect(() => {
    offlineDb.countOrders().then(setOfAll, () => setOfAll(0)) // no storage: nothing waits in it
  }, [])
  return signedIn ? ofTheShop : ofAll
}
