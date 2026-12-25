/** Where the app is open. The steps that install it differ from one to the next (guide.json). */
export type InstallPlace =
  | 'ios-safari'
  | 'ios-other'
  | 'android-chrome'
  | 'android-other'
  | 'desktop-chromium'
  | 'desktop-other'
  | 'line'
  | 'in-app'

const IN_APP =
  /FBA[NV]\/|FB_IAB|Instagram|TikTok|musical_ly|Bytedance|MicroMessenger|KAKAOTALK|GSA\//
const OTHER_ON_IOS = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser/
const OTHER_CHROMIUM =
  /SamsungBrowser|EdgA|OPR\/|YaBrowser|DuckDuckGo|UCBrowser|HuaweiBrowser|MiuiBrowser|HeyTapBrowser|VivoBrowser/

/** The order matters: LINE on an iPhone also says "Safari", and an app's own browser "Chrome". */
export function installPlaceOf({
  userAgent,
  platform,
  maxTouchPoints,
}: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>): InstallPlace {
  const says = (pattern: RegExp) => pattern.test(userAgent)
  if (says(/\bLine\//i)) return 'line'
  // An iPad says it is a Mac; only its touch screen gives it away.
  const apple = says(/iPhone|iPad|iPod/) || (platform === 'MacIntel' && maxTouchPoints > 1)
  // Any other app that shows pages in a view of its own.
  if (says(IN_APP) || (apple ? !says(/Safari\//) : says(/; wv\)/))) return 'in-app'
  if (apple) return says(OTHER_ON_IOS) ? 'ios-other' : 'ios-safari'
  const chromium = says(/Chrome\//) && !says(OTHER_CHROMIUM)
  if (says(/Android/)) return chromium ? 'android-chrome' : 'android-other'
  return chromium ? 'desktop-chromium' : 'desktop-other'
}

export const isPhoneOrTablet = (place: InstallPlace) => !place.startsWith('desktop')

/**
 * Whether installing leads to another browser, or to an app with a storage of its own (Apple).
 * What this browser keeps is not there: the session, and here the sales that wait to be sent.
 */
export const leavesStorageBehind = (place: InstallPlace) =>
  !['android-chrome', 'android-other', 'desktop-chromium'].includes(place)
