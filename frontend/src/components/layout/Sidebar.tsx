import { CalendarClock, Lock, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import { type ComponentProps, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation } from 'react-router'
import type { NavItem } from '@/app/navigation'
import { useMediaQuery } from '@/components/ui'
import { featureOn, useSubscription } from '@/features/subscription/api'
import { cn } from '@/lib/cn'
import { planNotice } from './plan-notice'
import { useOnTill } from './shell'

const PLAN_PATH = '/subscription'

/** The name of an icon-only link, beside it. `top` is the middle of the link in the window. */
interface Tip {
  text: string
  top: number
  left: number
}

/**
 * The dark menu beside the page, from 768 px up: icons with names from 1280 px, icons only below
 * and always on the till. The button at its foot changes that; the choice is kept on the device,
 * one for wide screens and one for tablets. On the till the full menu opens over the page, and
 * closes again by itself.
 */
export function Rail({ pages }: { pages: readonly NavItem[] }) {
  const { t } = useTranslation()
  const { key } = useLocation()
  const onTill = useOnTill()
  const wide = useMediaQuery('(width >= 80rem)')
  const [choice, choose] = useRailChoice(wide ? 'wide' : 'narrow')
  // The visit during which it was opened over the till: any navigation closes it.
  const [openDuring, setOpenDuring] = useState<string | null>(null)
  const over = onTill && openDuring === key
  const expanded = onTill ? over : (choice ?? wide)
  const [tip, setTip] = useState<Tip | null>(null)
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen
  const toggleLabel = expanded ? t('nav.collapse') : t('nav.expand')

  const close = () => setOpenDuring(null)

  function toggle() {
    setTip(null)
    if (onTill) setOpenDuring(over ? null : key)
    else choose(!expanded)
  }

  /** On hover and on keyboard focus. The text is the link's own name, so readers skip it. */
  const tipFor = (text: string) =>
    expanded
      ? {}
      : {
          onMouseEnter: (event: { currentTarget: Element }) => setTip(at(event, text)),
          onMouseLeave: () => setTip(null),
          onFocus: (event: { currentTarget: Element }) => {
            if (event.currentTarget.matches(':focus-visible')) setTip(at(event, text))
          },
          onBlur: () => setTip(null),
        }

  return (
    <>
      {over && (
        <>
          <div aria-hidden="true" className={cn('shrink-0', widths.collapsed)} />
          <div
            aria-hidden="true"
            onClick={close}
            className="fixed inset-0 z-30 cursor-pointer bg-black/50"
          />
        </>
      )}
      <aside
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          setTip(null)
          close()
        }}
        onBlur={(event) => {
          const next = event.relatedTarget
          if (over && next && !event.currentTarget.contains(next)) close()
        }}
        className={cn(
          'flex shrink-0 flex-col bg-rail text-rail-fg',
          'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]',
          expanded ? widths.expanded : widths.collapsed,
          over && 'fixed inset-y-0 left-0 z-40 shadow-dialog',
        )}
      >
        <Brand expanded={expanded} />
        <NavList
          pages={pages}
          expanded={expanded}
          linkProps={tipFor}
          onNavigate={() => {
            setTip(null)
            close()
          }}
        />
        <div className="flex shrink-0 flex-col gap-1 p-3 [@media(max-height:30rem)]:py-1">
          <PlanNotice pages={pages} expanded={expanded} linkProps={tipFor} />
          <button
            type="button"
            aria-expanded={expanded}
            onClick={toggle}
            className={cn(railItem, 'text-rail-muted hover:text-rail-fg')}
            aria-label={toggleLabel}
            {...tipFor(toggleLabel)}
          >
            <ToggleIcon className="size-5 shrink-0" aria-hidden="true" />
            {expanded && <span aria-hidden="true">{toggleLabel}</span>}
          </button>
        </div>
      </aside>
      {tip && (
        <div
          aria-hidden="true"
          style={{ top: tip.top, left: tip.left }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium text-fg shadow-dropdown"
        >
          {tip.text}
        </div>
      )}
    </>
  )
}

function at({ currentTarget }: { currentTarget: Element }, text: string): Tip {
  const box = currentTarget.getBoundingClientRect()
  return { text, top: box.top + box.height / 2, left: box.right + 12 }
}

/** The whole menu on a phone, opened from the bottom bar. Mount it only while open. */
export function MenuDrawer({ pages, onClose }: { pages: readonly NavItem[]; onClose: () => void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)

  // A modal dialog of the browser: it holds the focus, closes with Esc and shuts off the page.
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      aria-label={t('nav.main')}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose()
      }}
      className={cn(
        'm-0 h-dvh max-h-none w-[min(20rem,86vw)] max-w-none flex-col bg-rail p-0 text-rail-fg backdrop:bg-black/50 open:flex',
        'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]',
        'transition-transform duration-(--sa-motion-base) starting:open:-translate-x-full',
      )}
    >
      <div className="flex items-center justify-between pr-2">
        <Brand expanded />
        <button
          type="button"
          aria-label={t('nav.closeMenu')}
          onClick={onClose}
          className="flex size-11 cursor-pointer items-center justify-center rounded-lg text-rail-muted hover:text-rail-fg focus-visible:outline-rail-focus"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <NavList pages={pages} expanded onNavigate={onClose} />
      <div className="shrink-0 p-3 empty:hidden">
        <PlanNotice pages={pages} expanded onNavigate={onClose} />
      </div>
    </dialog>
  )
}

const widths = {
  expanded: 'w-[calc(16.5rem+env(safe-area-inset-left))]',
  collapsed: 'w-[calc(4.5rem+env(safe-area-inset-left))]',
}

const railItem =
  'flex h-12 w-full shrink-0 cursor-pointer items-center gap-3 rounded-lg px-3.5 font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rail-focus'

/** Extra handlers for a link that shows its name only as a tip. */
type LinkProps = (name: string) => Partial<ComponentProps<'a'>>

function Brand({ expanded }: { expanded: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-16 shrink-0 items-center gap-3 px-4 [@media(max-height:30rem)]:h-12">
      <img src="/logo.svg" alt="" className="size-10 [@media(max-height:30rem)]:size-8" />
      {expanded && (
        <p className="min-w-0">
          <span className="block truncate font-semibold">{t('app.name')}</span>
          <span className="block truncate text-xs text-rail-muted">{t('app.tagline')}</span>
        </p>
      )}
    </div>
  )
}

function NavList({
  pages,
  expanded,
  linkProps = () => ({}),
  onNavigate,
}: {
  pages: readonly NavItem[]
  expanded: boolean
  linkProps?: LinkProps
  onNavigate: () => void
}) {
  const { t } = useTranslation()
  const plan = useSubscription().data

  return (
    <nav
      aria-label={t('nav.main')}
      className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 [scrollbar-width:none]"
    >
      <ul className="flex flex-col gap-1">
        {pages.map(({ path, labelKey, icon: Icon, feature }) => {
          const label = t(labelKey)
          // Not hidden: then nobody could find out why a page is missing. It says so when opened.
          const locked = feature !== undefined && !featureOn(plan, feature)
          const name = locked ? `${label} (${t('plan.locked')})` : label
          return (
            <li key={path}>
              <NavLink
                to={path}
                onClick={onNavigate}
                aria-label={expanded && !locked ? undefined : name}
                className={({ isActive }) =>
                  cn(
                    railItem,
                    'relative',
                    isActive
                      ? 'bg-rail-active text-rail-active-fg'
                      : locked
                        ? 'text-rail-muted hover:bg-white/10'
                        : 'text-rail-fg hover:bg-white/10',
                  )
                }
                {...linkProps(name)}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                {expanded && <span className="min-w-0 flex-1 truncate">{label}</span>}
                {locked && (
                  <Lock
                    className={
                      expanded ? 'size-4 shrink-0' : 'absolute right-1.5 bottom-1.5 size-3.5'
                    }
                    aria-hidden="true"
                  />
                )}
              </NavLink>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Says that the plan is ending or overdue, to those who may open its page. */
function PlanNotice({
  pages,
  expanded,
  linkProps = () => ({}),
  onNavigate,
}: {
  pages: readonly NavItem[]
  expanded: boolean
  linkProps?: LinkProps
  onNavigate?: () => void
}) {
  const { t } = useTranslation()
  const notice = planNotice(useSubscription().data, t)
  if (!notice || !pages.some((item) => item.path === PLAN_PATH)) return null

  if (!expanded) {
    const name = `${notice} ${t('plan.view')}`
    return (
      <Link
        to={PLAN_PATH}
        aria-label={name}
        className={cn(railItem, 'text-rail-accent hover:bg-white/10')}
        {...linkProps(notice)}
      >
        <CalendarClock className="size-5 shrink-0" aria-hidden="true" />
      </Link>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-tile border border-white/20 bg-white/5 p-3 text-sm">
      <p className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 size-4 shrink-0 text-rail-accent" aria-hidden="true" />
        {notice}
      </p>
      <Link
        to={PLAN_PATH}
        onClick={onNavigate}
        className="flex h-11 items-center justify-center rounded-lg border border-white/30 font-semibold hover:bg-white/10 focus-visible:outline-rail-focus"
      >
        {t('plan.view')}
      </Link>
    </div>
  )
}

const CHOICE_KEY = 'senic.sidebar'

/** Whether the person expanded (true) or collapsed the menu on this device; null = never chose. */
function useRailChoice(screen: 'wide' | 'narrow') {
  const [choices, setChoices] = useState(readChoices)
  const choose = (expanded: boolean) => {
    const next = { ...choices, [screen]: expanded }
    setChoices(next)
    try {
      localStorage.setItem(CHOICE_KEY, JSON.stringify(next))
    } catch {
      // No storage: the choice holds until the page is reloaded.
    }
  }
  return [choices[screen] ?? null, choose] as const
}

function readChoices(): Partial<Record<'wide' | 'narrow', boolean>> {
  try {
    const { wide, narrow } = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? '{}') as Record<
      string,
      unknown
    >
    return {
      ...(typeof wide === 'boolean' && { wide }),
      ...(typeof narrow === 'boolean' && { narrow }),
    }
  } catch {
    return {}
  }
}
