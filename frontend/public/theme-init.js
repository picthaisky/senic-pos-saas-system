// Apply the saved theme before first paint (same key as src/stores/theme.ts).
try {
  var t = localStorage.getItem('senic.theme')
  if (t !== 'light' && t !== 'dark')
    t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = t
} catch {
  // Storage can be blocked: the app then starts in its own default.
}
