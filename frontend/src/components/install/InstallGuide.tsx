import { lazy, Suspense } from 'react'
import { loadGuide, useInstall } from './install'

const InstallDialog = lazy(() =>
  loadGuide().then(([dialog]) => ({ default: dialog.InstallDialog })),
)

/** The steps that install the app on this device, once someone asks for them. */
export function InstallGuide() {
  const open = useInstall((state) => state.guideOpen)
  if (!open) return null
  return (
    <Suspense>
      <InstallDialog onClose={() => useInstall.setState({ guideOpen: false })} />
    </Suspense>
  )
}
