import { CARD_BOX, Drawing } from './iso'
import { type IllustrationProps, Picture } from './Picture'

function draw() {
  const art = new Drawing()
  art.shadow(-22, -14, 66, 56)
  // An open box: the far walls, the inside, the near walls, then the four flaps.
  art.left(-20, -20, 0, 48, 34, 'card3')
  art.right(-20, -20, 0, 48, 34, 'card2')
  art.top(-20, -20, 0, 48, 48, 'card3')
  art.top(-20, -20, 0.1, 48, 48, 'ink', 0.45)
  art.face(
    [
      [-20, -20, 34],
      [28, -20, 34],
      [28, -36, 44],
      [-20, -36, 44],
    ],
    'card1',
  )
  art.face(
    [
      [-20, -20, 34],
      [-20, 28, 34],
      [-36, 28, 44],
      [-36, -20, 44],
    ],
    'card2',
  )
  art.left(28, -20, 0, 48, 34, CARD_BOX[1])
  art.right(28, -20, 0, 48, 34, CARD_BOX[2])
  art.left(28.2, -1, 18, 10, 16, 'teal2')
  art.face(
    [
      [-20, 28, 34],
      [28, 28, 34],
      [28, 42, 24],
      [-20, 42, 24],
    ],
    'card1',
  )
  art.face(
    [
      [28, -20, 34],
      [28, 28, 34],
      [42, 28, 24],
      [42, -20, 24],
    ],
    'card2',
  )
  return art.shapes
}

/** An open box with nothing in it. */
export function NoProductsIllustration(props: IllustrationProps) {
  return <Picture draw={draw} {...props} />
}
