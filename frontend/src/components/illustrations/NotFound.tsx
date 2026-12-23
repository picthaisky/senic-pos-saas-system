import { CARD_BOX, Drawing, TEAL_BOX, WHITE_BOX } from './iso'
import { type IllustrationProps, Picture } from './Picture'

function draw() {
  const art = new Drawing()
  art.shadow(-10, 4, 34, 22)
  art.box(-3, 9, 0, 6, 6, 76, CARD_BOX)
  art.box(-34, 15, 48, 60, 4, 20, TEAL_BOX)
  // The upper board asks, the lower one has nothing on it.
  art.onLeft([-4, 19.2, 58], 'M-4-3a4 4 0 1 1 5.500 3.700q-1.500.800-1.500 2.800M0 7v.1', {
    stroke: 'white1',
    width: 2.6,
  })
  art.box(-20, 15, 25, 54, 4, 17, WHITE_BOX)
  return art.shapes
}

/** A signpost that does not know the way. */
export function NotFoundIllustration(props: IllustrationProps) {
  return <Picture draw={draw} {...props} />
}
