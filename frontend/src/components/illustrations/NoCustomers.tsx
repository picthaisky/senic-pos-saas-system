import { disc, Drawing, WHITE_BOX } from './iso'
import { type IllustrationProps, Picture } from './Picture'

function draw() {
  const art = new Drawing()
  art.shadow(-34, 0, 84, 24)
  // Two membership cards standing one behind the other, the front one without a name.
  art.box(-30, -22, 4, 62, 4, 40, ['teal1', 'teal2', 'teal3'])
  art.box(-34, 4, 0, 68, 4, 44, WHITE_BOX)
  art.left(8.2, -34, 34, 68, 10, 'teal2')
  art.onLeft([-18, 8.2, 18], disc(0, -5, 5.5), { fill: 'teal1' })
  art.onLeft([-18, 8.2, 18], 'M-10 11a10 9 0 0 1 20 0z', { fill: 'teal1' })
  art.left(8.2, 0, 23, 26, 4, 'line')
  art.left(8.2, 0, 14, 18, 4, 'line')
  art.left(8.2, 0, 6, 10, 3, 'amber')
  return art.shapes
}

/** A blank membership card. */
export function NoCustomersIllustration(props: IllustrationProps) {
  return <Picture draw={draw} {...props} />
}
