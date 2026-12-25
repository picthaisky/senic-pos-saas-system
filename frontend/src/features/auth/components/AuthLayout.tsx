import { type ComponentType, lazy, type ReactNode, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@/components/ui'
import type { Language } from '@/i18n'
import { cn } from '@/lib/cn'

// Only screens with room for it download the picture. It is decoration: when its file cannot be
// had (no network, a new version was deployed), the page works without it.
const ShopScene = lazy<ComponentType>(() =>
  import('@/components/illustrations/ShopScene').catch(() => ({ default: () => null })),
)

// The panel grows a little lighter towards its lower corner. Written out here: the gradient classes
// of Tailwind are not used anywhere else and would add 2 kB to every page's style sheet.
const PANEL_LIGHT = {
  backgroundImage:
    'linear-gradient(165deg, transparent 40%, color-mix(in srgb, var(--sa-sidebar-active-bg) 40%, transparent))',
}

/**
 * The frame of the pages before sign-in: sign in, set a new password, support link. From 1024 px
 * a dark panel with the shop stands beside the form; below that there is only the form.
 */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const wide = useMediaQuery('(width >= 64rem)')

  return (
    <div className="flex min-h-dvh bg-surface">
      {wide && (
        <div
          style={PANEL_LIGHT}
          className="sticky top-0 flex h-dvh w-1/2 shrink-0 flex-col bg-rail px-10 pt-10 pb-8 text-rail-fg xl:px-14"
        >
          <Brand muted="text-rail-muted" />
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Suspense fallback={null}>
              <ShopScene />
            </Suspense>
          </div>
        </div>
      )}
      <main
        className={cn(
          'flex min-w-0 flex-1 flex-col [--gap:1.25rem] sm:[--gap:2rem]',
          'pr-[max(var(--gap),env(safe-area-inset-right))] pl-[max(var(--gap),env(safe-area-inset-left))]',
          'pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]',
        )}
      >
        <div className="flex items-center justify-between gap-3">
          {!wide && <Brand muted="text-muted" />}
          <LanguageSwitch />
        </div>
        <div className="mx-auto flex w-full max-w-[26.25rem] flex-1 flex-col justify-center py-8">
          <h1 className="mb-6 text-page font-bold">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  )
}

function Brand({ muted }: { muted: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 items-center gap-3 lg:gap-4">
      <img src="/logo.svg" alt="" className="size-11 shrink-0 lg:size-14" />
      <p className="min-w-0">
        <span className="block truncate text-lg font-bold lg:text-2xl">{t('app.name')}</span>
        <span className={cn('block truncate text-sm lg:text-base', muted)}>{t('app.tagline')}</span>
      </p>
    </div>
  )
}

/** Each language in its own words, so that someone who cannot read the page finds theirs. */
const CHOICES: readonly { language: Language; text: string; name: string }[] = [
  { language: 'th', text: 'ไทย', name: 'ภาษาไทย' },
  { language: 'en', text: 'EN', name: 'English' },
]

function LanguageSwitch() {
  const { t, i18n } = useTranslation()
  return (
    <div
      role="group"
      aria-label={t('auth.language')}
      className="ml-auto flex shrink-0 rounded-lg border border-border-strong"
    >
      {CHOICES.map(({ language, text, name }) => {
        const pressed = i18n.language === language
        return (
          <button
            key={language}
            type="button"
            lang={language}
            aria-label={name}
            aria-pressed={pressed}
            onClick={() => void i18n.changeLanguage(language)}
            className={cn(
              'h-11 min-w-14 cursor-pointer px-3 text-sm transition-colors first:rounded-l-[9px] last:rounded-r-[9px]',
              pressed
                ? 'bg-primary-soft font-semibold text-primary-strong'
                : 'text-muted hover:bg-surface-hover hover:text-fg',
            )}
          >
            {text}
          </button>
        )
      })}
    </div>
  )
}
