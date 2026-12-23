import { type ComponentType, lazy, Suspense } from 'react'
import type { IllustrationProps } from './Picture'

// For the notices that are part of the app's first file (no access, not in the plan, unknown
// address): they are seldom seen, so their pictures come when they are. A picture that cannot be
// had is left out; it must never take the page down with it.
function onDemand(load: () => Promise<ComponentType<IllustrationProps>>) {
  const Illustration = lazy<ComponentType<IllustrationProps>>(() =>
    load().then(
      (component) => ({ default: component }),
      () => ({ default: () => null }),
    ),
  )
  /** The box has the picture's height from the start, so nothing moves when it arrives. */
  return function OnDemand() {
    return (
      <div className="h-28">
        <Suspense fallback={null}>
          <Illustration />
        </Suspense>
      </div>
    )
  }
}

export const LazyLockedIllustration = onDemand(() =>
  import('./Locked').then((file) => file.LockedIllustration),
)
export const LazyNotFoundIllustration = onDemand(() =>
  import('./NotFound').then((file) => file.NotFoundIllustration),
)
