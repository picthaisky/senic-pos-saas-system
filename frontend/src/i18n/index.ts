import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import th from './locales/th.json'
import type install from './locales/th-install.json'
import type office from './locales/th-office.json'

export const LANGUAGES = ['th', 'en'] as const
export type Language = (typeof LANGUAGES)[number]

const STORAGE_KEY = 'senic.lang'

// The Thai files are the source of truth for keys; `t('...')` is type-checked against it.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof th & typeof office & typeof install }
  }
}

function initialLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'en' ? 'en' : 'th'
}

i18n.on('languageChanged', (language) => {
  localStorage.setItem(STORAGE_KEY, language)
  document.documentElement.lang = language
})

// Thai is part of the app's first file. The English texts are a file of their own, fetched when
// someone chooses English: most tills never do. The service worker keeps that file on the
// device, so switching works offline too.
const onDemand: BackendModule = {
  type: 'backend',
  init: () => {},
  read: (_language, _namespace, callback) => {
    import('./locales/en.json').then(
      (file) => callback(null, file.default),
      // The screen stays in Thai; the next start tries again.
      (error: Error) => callback(error, false),
    )
  },
}

/**
 * Settles when the texts of the first language are there. main.tsx waits for it, so a till set to
 * English does not flash Thai. `changeLanguage` waits for the texts by itself.
 */
export const i18nReady = i18n
  .use(onDemand)
  .use(initReactI18next)
  .init({
    resources: { th: { translation: { ...th } } },
    partialBundledLanguages: true, // Thai is here, English comes from the backend above
    supportedLngs: LANGUAGES,
    lng: initialLanguage(),
    fallbackLng: 'th',
    interpolation: { escapeValue: false }, // React already escapes
  })

/** Loads a file of Thai texts once. A failure is that of its page: the next attempt asks again. */
function thaiTexts(load: () => Promise<{ default: object }>): () => Promise<void> {
  let loading: Promise<void> | undefined
  return () =>
    (loading ??= load().then(
      (file) => void i18n.addResourceBundle('th', 'translation', file.default, true),
      (error: unknown) => {
        loading = undefined
        throw error
      },
    ))
}

/**
 * The Thai texts of pages that are opened in the office and never at the till. The router fetches
 * them together with such a page, so that the first file of the app stays small.
 */
export const loadOfficeTexts = thaiTexts(() => import('./locales/th-office.json'))
/** Those about installing the app, for what offers it (components/install). */
export const loadInstallTexts = thaiTexts(() => import('./locales/th-install.json'))

export default i18n
