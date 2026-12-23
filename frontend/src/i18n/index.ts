import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import th from './locales/th.json'

export const LANGUAGES = ['th', 'en'] as const
export type Language = (typeof LANGUAGES)[number]

const STORAGE_KEY = 'senic.lang'

// th.json is the source of truth for keys; `t('...')` is type-checked against it.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof th }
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
    resources: { th: { translation: th } },
    partialBundledLanguages: true, // Thai is here, English comes from the backend above
    supportedLngs: LANGUAGES,
    lng: initialLanguage(),
    fallbackLng: 'th',
    interpolation: { escapeValue: false }, // React already escapes
  })

export default i18n
