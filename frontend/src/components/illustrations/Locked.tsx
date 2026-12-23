import { Drawing, TEAL_BOX, WHITE_BOX } from './iso'
import { type IllustrationProps, Picture } from './Picture'

function draw() {
  const art = new Drawing()
  art.shadow(-26, -14, 68, 56)
  art.box(-26, -22, 0, 56, 48, 46, WHITE_BOX)
  art.box(-26, -22, 46, 56, 48, 5, TEAL_BOX)
  // The shutter, and the padlock on it.
  art.left(26.2, -20, 0, 44, 40, 'teal2')
  for (let i = 1; i < 6; i++) art.left(26.3, -20, i * 6.7, 44, 1.5, 'teal3')
  const lock = [2, 26.4, 18] as const
  art.onLeft(lock, 'M-6-3v-6a6 6 0 0 1 12 0v6', { stroke: 'white1', width: 3.5 })
  art.onLeft(lock, 'M-9-4h18a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-18a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z', {
    fill: 'amber',
  })
  art.onLeft(lock, 'M0 2v5', { stroke: 'ink', width: 3 })
  return art.shapes
}

/** A closed shutter with a padlock. */
export function LockedIllustration(props: IllustrationProps) {
  return <Picture draw={draw} {...props} />
}
