import {
  BellRing,
  Bell,
  BellOff,
  ChevronDown,
  Download,
  KeyRound,
  Languages,
  Lock,
  LogOut,
  type LucideIcon,
  Moon,
  ReceiptText,
  Sun,
} from 'lucide-react'
import {
  type ComponentProps,
  lazy,
  type RefObject,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { usePushToggle } from '@/components/PushToggle'
import { installApp, useCanInstall } from '@/components/install/install'
import { Button, ConfirmDialog, Spinner } from '@/components/ui'
import { signOut, type SignOutQuestion, useSignOutQuestion } from '@/features/auth/sign-out'
import { exportQueue } from '@/features/pos/offline/export'
import { useOrderQueue } from '@/features/pos/offline/queue'
import { useShopSettings } from '@/features/shop/api'
import { cn } from '@/lib/cn'
import { hasAnyRole, type User, useAuthStore } from '@/stores/auth'
import { useNetworkStore } from '@/stores/network'
import { useThemeStore } from '@/stores/theme'
import { toast } from '@/stores/toast'
import { initials } from './initials'
import { useMaySell } from './shell'

const ChangePasswordModal = lazy(() =>
  import('@/features/auth/components/ChangePasswordModal').then((m) => ({
    default: m.ChangePasswordModal,
  })),
)
const OwnSalesModal = lazy(() =>
  import('@/features/orders/components/OwnSalesModal').then((m) => ({ default: m.OwnSalesModal })),
)
const RestoreQueueButton = lazy(() =>
  import('@/features/pos/components/RestoreQueueButton').then((m) => ({
    default: m.RestoreQueueButton,
  })),
)

/** Everything about the person and this device, behind one button. */
export function UserMenu() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.user)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [showingSales, setShowingSales] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  // What was found when "sign out" was pressed. It is asked about until it is answered, also
  // when the last waiting sale is sent meanwhile.
  const [asked, setAsked] = useState<SignOutQuestion | null>(null)
  const question = useSignOutQuestion()
  // Here and not in the panel: it also keeps this browser registered for whoever is signed in.
  const push = usePushToggle()

  const role = useRoleName(user)

  if (!user) return null

  /** With the focus on the trigger, a dialog opened next gives it back when it closes. */
  function closeForDialog() {
    trigger.current?.focus()
    setOpen(false)
  }

  async function handleSignOut() {
    setSigningOut(true)
    await signOut() // RequireAuth then redirects to the login page
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={t('topbar.userMenu')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
        className="flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full transition-colors hover:bg-surface-hover xl:border xl:border-border xl:bg-surface xl:pr-3 xl:pl-1 xl:hover:bg-surface-hover"
      >
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-strong xl:size-9"
        >
          {signingOut ? <Spinner /> : initials(user.name)}
        </span>
        <span className="hidden max-w-40 min-w-0 flex-col text-left xl:flex">
          <span className="truncate text-sm font-semibold">{user.name}</span>
          <span className="truncate text-xs text-muted">{role}</span>
        </span>
        <ChevronDown className="hidden size-4 shrink-0 text-muted xl:block" aria-hidden="true" />
      </button>

      {open && (
        <Panel id={panelId} trigger={trigger} onClose={() => setOpen(false)}>
          <MenuContent
            user={user}
            push={push}
            signingOut={signingOut}
            onClose={() => setOpen(false)}
            onOwnSales={() => {
              closeForDialog()
              setShowingSales(true)
            }}
            onInstall={() => {
              closeForDialog()
              void installApp()
            }}
            onChangePassword={() => {
              closeForDialog()
              setChangingPassword(true)
            }}
            onSignOut={() => {
              if (question === null) {
                void handleSignOut()
                return
              }
              closeForDialog()
              setAsked(question)
            }}
          />
        </Panel>
      )}

      {changingPassword && (
        <Suspense>
          <ChangePasswordModal onClose={() => setChangingPassword(false)} />
        </Suspense>
      )}
      {showingSales && (
        <Suspense>
          <OwnSalesModal onClose={() => setShowingSales(false)} />
        </Suspense>
      )}
      <SignOutDialog
        question={asked && (question ?? asked)}
        loading={signingOut}
        onConfirm={() => void handleSignOut()}
        onCancel={() => setAsked(null)}
      />
    </>
  )
}

/** A support session reads as an owner does, but is not the owner of the shop. */
function useRoleName(user: User | null): string {
  const { t } = useTranslation()
  if (!user) return ''
  return user.isSupport ? t('support.title') : t(`roles.${user.role}`)
}

/**
 * The panel below the button. In the browser's top layer (popover), because on the till the
 * button stands in a page whose parts scroll and overlap; there it could be cut off or covered.
 */
function Panel({
  id,
  trigger,
  onClose,
  children,
}: {
  id: string
  trigger: RefObject<HTMLButtonElement | null>
  onClose: () => void
  children: React.ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ top: 0, right: 0 })

  useLayoutEffect(() => {
    const measure = () => {
      const box = trigger.current?.getBoundingClientRect()
      const width = document.documentElement.clientWidth
      if (box) setPlace({ top: box.bottom + 8, right: Math.max(8, width - box.right) })
    }
    measure()
    // Without popovers in the browser it stays an ordinary fixed box; with the attribute in the
    // markup, such a browser would not show it.
    const box = panel.current
    if (box && 'showPopover' in box) {
      box.popover = 'manual'
      box.showPopover()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [trigger])

  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  useEffect(() => {
    const isInside = (target: EventTarget | null) =>
      target instanceof Node &&
      (panel.current?.contains(target) || trigger.current?.contains(target))
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      trigger.current?.focus()
      latestClose.current()
    }
    const onOutside = (event: Event) => {
      if (!isInside(event.target)) latestClose.current()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('focusin', onOutside)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('focusin', onOutside)
    }
  }, [trigger])

  return (
    <div
      ref={panel}
      id={id}
      style={{
        top: place.top,
        right: place.right,
        maxHeight: `calc(100dvh - ${place.top + 8}px - env(safe-area-inset-bottom))`,
      }}
      className="fixed inset-auto z-50 m-0 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-surface p-2 text-fg shadow-dropdown"
    >
      {children}
    </div>
  )
}

function MenuContent({
  user,
  push,
  signingOut,
  onClose,
  onOwnSales,
  onInstall,
  onChangePassword,
  onSignOut,
}: {
  user: User
  push: ReturnType<typeof usePushToggle>
  signingOut: boolean
  onClose: () => void
  onOwnSales: () => void
  onInstall: () => void
  onChangePassword: () => void
  onSignOut: () => void
}) {
  const { t, i18n } = useTranslation()
  const online = useNetworkStore((state) => state.online)
  const theme = useThemeStore((state) => state.theme)
  const toggleTheme = useThemeStore((state) => state.toggleTheme)
  const canInstall = useCanInstall()
  const shop = useShopSettings().data
  const shopName = shop?.shopName
  const maySell = useMaySell()
  const role = useRoleName(user)
  // An older API does not send the setting, and has no such figures either.
  const seesOwnSales =
    maySell &&
    shop?.cashierSeesOwnSales !== undefined &&
    (shop.cashierSeesOwnSales || hasAnyRole(user, ['Admin', 'Owner']))

  return (
    <>
      <div className="mb-1 border-b border-border px-3 pt-1 pb-3">
        <p className="font-semibold break-words">{user.name}</p>
        <p className="text-sm text-muted">{role}</p>
        <p className="text-sm break-words text-muted">{user.email}</p>
        {shopName && <p className="text-sm break-words text-muted">{shopName}</p>}
      </div>

      {seesOwnSales && (
        <MenuButton icon={ReceiptText} onClick={onOwnSales}>
          {t('ownSales.title')}
        </MenuButton>
      )}
      <MenuButton
        icon={Languages}
        // The name of the other language, in that language.
        lang={i18n.language === 'th' ? 'en' : 'th'}
        onClick={() => void i18n.changeLanguage(i18n.language === 'th' ? 'en' : 'th')}
      >
        {t('topbar.switchLanguage')}
      </MenuButton>
      <MenuButton icon={theme === 'light' ? Moon : Sun} onClick={toggleTheme}>
        {theme === 'light' ? t('topbar.switchToDark') : t('topbar.switchToLight')}
      </MenuButton>

      {push.locked ? (
        <MenuButton
          icon={Bell}
          aria-label={`${t('push.turnOn')} (${t('plan.locked')})`}
          onClick={() => {
            onClose()
            toast.info(t('plan.notIncluded'))
          }}
        >
          <span className="flex-1 text-muted">{t('push.turnOn')}</span>
          <Lock className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </MenuButton>
      ) : (
        push.state && (
          <MenuButton
            icon={push.state === 'on' ? BellRing : push.state === 'blocked' ? BellOff : Bell}
            disabled={push.busy || !online}
            onClick={() => {
              onClose() // the answer is a toast, which on a phone would be behind the menu
              void push.toggle()
            }}
          >
            {push.state === 'on' ? t('push.turnOff') : t('push.turnOn')}
          </MenuButton>
        )
      )}
      {canInstall && push.installFirst && (
        <p className="px-3 pt-2 pb-1 pl-11 text-sm text-muted">{t('push.installFirst')}</p>
      )}
      {canInstall && (
        <MenuButton icon={Download} onClick={onInstall}>
          {t('pwa.install')}
        </MenuButton>
      )}

      {maySell && (
        // For a device that replaces a broken one: it has no waiting sales, and so no list of
        // them to open. A chosen file closes the menu: the answer is a toast.
        <div
          onChange={onClose}
          className="my-1 border-y border-border py-1 [&>button]:w-full [&>button]:justify-start [&>button]:gap-3 [&>button]:px-3 [&>button]:text-sm [&>button]:font-normal"
        >
          <Suspense fallback={<div className="h-11" />}>
            <RestoreQueueButton variant="ghost" />
          </Suspense>
          <p className="px-3 pb-2 pl-11 text-xs text-muted">{t('offline.restore.hint')}</p>
        </div>
      )}

      {!user.isSupport && (
        <MenuButton
          icon={KeyRound}
          disabled={!online} // needs the server
          onClick={onChangePassword}
        >
          {t('account.changePassword')}
        </MenuButton>
      )}
      <MenuButton
        icon={LogOut}
        disabled={signingOut}
        aria-busy={signingOut || undefined}
        onClick={onSignOut}
      >
        {t('topbar.logout')}
      </MenuButton>
    </>
  )
}

function MenuButton({
  icon: Icon,
  children,
  ...props
}: ComponentProps<'button'> & { icon: LucideIcon }) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-hover',
        'focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
      )}
      {...props}
    >
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      {children}
    </button>
  )
}

/** One dialog for all there is to lose: a second one in a row would be clicked away. */
function SignOutDialog({
  question,
  loading,
  onConfirm,
  onCancel,
}: {
  question: SignOutQuestion | null
  loading: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const waiting = useOrderQueue((state) => state.orders)
  const { cartItems = 0, waitingSales = 0, unansweredBill = false } = question ?? {}
  const losesCart = cartItems > 0

  return (
    <ConfirmDialog
      open={question !== null}
      title={losesCart ? t('pos.signOut.title') : t('offline.logoutTitle')}
      confirmLabel={losesCart ? t('pos.signOut.confirm') : t('topbar.logout')}
      cancelLabel={losesCart ? t('pos.signOut.stay') : undefined}
      loading={loading}
      onConfirm={onConfirm}
      onCancel={() => !loading && onCancel()}
    >
      <div className="flex flex-col gap-3">
        {unansweredBill && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">
            {t('pos.signOut.unanswered')}
          </p>
        )}
        {losesCart && <p>{t('pos.signOut.cart', { count: cartItems })}</p>}
        {waitingSales > 0 && (
          <>
            <p>{t('offline.logoutWarning', { count: waitingSales })}</p>
            <Button
              variant="secondary"
              className="self-start"
              disabled={waiting.length === 0}
              onClick={() => exportQueue(waiting)}
            >
              <Download className="size-5" aria-hidden="true" />
              {t('offline.exportFile')}
            </Button>
          </>
        )}
      </div>
    </ConfirmDialog>
  )
}
