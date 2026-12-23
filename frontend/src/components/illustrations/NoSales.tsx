import { disc, Drawing, TEAL_BOX, WHITE_BOX } from './iso'
import { type IllustrationProps, Picture } from './Picture'

function draw() {
  const art = new Drawing()
  art.shadow(-24, -14, 66, 52)
  // The paper stands behind the front half of the printer.
  art.box(-26, -20, 0, 56, 22, 28, TEAL_BOX)
  art.box(-16, 0, 24, 36, 2, 47, WHITE_BOX)
  for (const [i, width] of [24, 28, 18].entries()) art.left(2.2, -12, 60 - i * 8, width, 3, 'line')
  art.left(2.2, -12, 33, 14, 4, 'teal2')
  art.left(2.2, 6, 33, 10, 4, 'line')
  art.box(-26, 3, 0, 56, 23, 22, TEAL_BOX)
  art.top(-20, 8, 22.2, 14, 10, 'mint')
  art.left(26.2, -20, 8, 26, 3, 'ink', 0.5)
  art.onLeft([20, 26.2, 10], disc(0, 0, 3), { fill: 'amber' })
  return art.shapes
}

/** A receipt printer with a blank receipt. */
export function NoSalesIllustration(props: IllustrationProps) {
  return <Picture draw={draw} {...props} />
}
