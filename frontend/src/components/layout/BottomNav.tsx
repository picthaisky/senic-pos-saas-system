import { Menu } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import type { NavItem } from '@/app/navigation'
import { cn } from '@/lib/cn'

// Not equal widths: the longest name needs more than a fifth of a narrow phone.
const tab =
  'relative flex min-h-15 min-w-11 flex-auto cursor-pointer flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-center text-xs font-medium focus-visible:-outline-offset-2'

interface BottomNavProps {
  tabs: readonly NavItem[]
  /** Opens the menu with all pages; left out when the tabs are all there is. */
  onOpenMenu?: () => void
  /** Put the focus on the menu button: the menu it opened was just closed. */
  focusMenu?: boolean
}

/**
 * The menu of a phone. The last row of the shell and not a layer over it, so it never covers
 * anything. It is taken away while the full menu is open: no link is there twice.
 */
export function BottomNav({ tabs, onOpenMenu, focusMenu }: BottomNavProps) {
  const { t } = useTranslation()
  const menu = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (focusMenu) menu.current?.focus()
  }, [focusMenu])

  return (
    <nav
      aria-label={t('nav.shortcuts')}
      className="flex shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      {tabs.map(({ path, labelKey, icon: Icon }) => (
        <NavLink
          key={path}
          to={path}
          className={({ isActive }) =>
            cn(
              tab,
              isActive
                ? // Not by colour alone: the line on top marks the page as well.
                  'text-primary before:absolute before:inset-x-3 before:top-0 before:h-0.75 before:rounded-b before:bg-primary'
                : 'text-muted',
            )
          }
        >
          <Icon className="size-6 shrink-0" aria-hidden="true" />
          {t(labelKey)}
        </NavLink>
      ))}
      {onOpenMenu && (
        <button
          ref={menu}
          type="button"
          aria-label={t('nav.openMenu')}
          aria-haspopup="dialog"
          onClick={onOpenMenu}
          className={cn(tab, 'text-muted')}
        >
          <Menu className="size-6 shrink-0" aria-hidden="true" />
          {t('nav.menu')}
        </button>
      )}
    </nav>
  )
}
