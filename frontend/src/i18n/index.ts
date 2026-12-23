import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import th from './locales/th.json'
import type office from './locales/th-office.json'

export const LANGUAGES = ['th', 'en'] as const
export type Language = (typeof LANGUAGES)[number]

const STORAGE_KEY = 'senic.lang'

// The Thai files are the source of truth for keys; `t('...')` is type-checked against it.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof th & typeof office }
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

let officeTexts: Promise<void> | undefined

/**
 * The Thai texts of pages that are opened in the office and never at the till (locales/
 * th-office.json). The router fetches them together with such a page, so that the first file of
 * the app stays small. A failure is that of the page: the next attempt asks again.
 */
export function loadOfficeTexts(): Promise<void> {
  officeTexts ??= import('./locales/th-office.json').then(
    (file) => void i18n.addResourceBundle('th', 'translation', file.default, true),
    (error: unknown) => {
      officeTexts = undefined
      throw error
    },
  )
  return officeTexts
}

export default i18n
