import { useTranslation } from 'react-i18next'
import guide from './guide.json'

export type GuideText = { th: string; en: string }

/** Writes a text of the guide in the app's language, with the phone's own words in the phone's. */
export function useGuideText() {
  const { t, i18n } = useTranslation()
  const phone = navigator.language.toLowerCase().startsWith('th') ? 'th' : 'en'
  const values: Record<string, string> = {
    ...guide.labels[phone],
    app: t('app.name'),
    address: window.location.host,
  }
  return (text: GuideText) =>
    text[i18n.language === 'en' ? 'en' : 'th'].replace(/{{(\w+)}}/g, (_, name) => values[name])
}
