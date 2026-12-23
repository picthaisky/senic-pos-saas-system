import { CARD_BOX, CART, disc, Drawing, type Fill, paintStyle, TEAL_BOX, WHITE_BOX } from './iso'

const GOODS: readonly Fill[] = [
  'viz-2',
  'viz-3',
  'viz-4',
  'white1',
  'viz-8',
  'viz-1',
  'viz-7',
  'viz-4',
  'viz-5',
  'viz-6',
  'white1',
  'viz-3',
]

function tree(scene: Drawing, x: number, y: number, size: number) {
  scene.shadow(x - 11 * size, y - 11 * size, 24 * size, 24 * size)
  scene.box(x - 2.5, y - 2.5, 0, 5, 5, 24 * size, CARD_BOX)
  scene.ball(x, y, 38 * size, 18 * size, 'teal2', 0.25)
}

function plant(scene: Drawing, x: number, y: number) {
  scene.box(x, y, 0, 13, 13, 12, CARD_BOX)
  scene.ball(x + 6.5, y + 6.5, 21, 10, 'teal2', 0.25)
}

function crate(scene: Drawing, x: number, fruit: Fill) {
  scene.shadow(x - 1, 208, 34, 24)
  scene.box(x, 206, 0, 30, 22, 13, CARD_BOX)
  scene.left(228.2, x, 6, 30, 1.5, 'card3')
  for (const y of [212, 221])
    for (let i = 0; i < 4; i++) scene.ball(x + 4.5 + i * 7, y, 15, 4.6, fruit)
}

function van(scene: Drawing, x: number, y: number) {
  scene.shadow(x - 4, y + 4, 116, 40)
  scene.box(x + 28, y, 8, 76, 36, 48, WHITE_BOX)
  scene.left(y + 36.2, x + 28, 20, 76, 7, 'teal2')
  scene.box(x, y, 8, 28, 36, 32, TEAL_BOX)
  scene.left(y + 36.2, x + 5, 24, 18, 12, 'glass')
  scene.left(y + 36.2, x, 11, 5, 5, 'amber')
  for (const wheel of [x + 17, x + 86]) {
    scene.onLeft([wheel, y + 36.5, 9], disc(0, 0, 10), { fill: 'ink' })
    scene.onLeft([wheel, y + 36.5, 9], disc(0, 0, 4.5), { fill: 'white3' })
  }
}

/** Two shelves of goods behind the window of the side wall, which faces right. */
function sideWindow(scene: Drawing) {
  scene.right(262.2, 58, 34, 122, 50, 'teal3')
  scene.right(262.4, 62, 38, 114, 42, 'glass')
  for (let i = 0; i < 3; i++) {
    const y = 68 + i * 38
    for (const z of [38, 60]) {
      scene.right(262.6, y, z, 28, 2, 'teal2')
      for (let k = 0; k < 4; k++)
        scene.right(262.7, y + 2 + k * 6.6, z + 2, 5, 9 + ((k * 3 + z) % 4) * 2, GOODS[k + i * 3])
    }
  }
}

/** The shop window with three shelves, and the door. */
function front(scene: Drawing) {
  scene.left(200.2, 68, 14, 112, 66, 'teal3')
  scene.left(200.4, 72, 18, 104, 58, 'glass')
  for (const [row, z] of [20, 38, 56].entries()) {
    scene.left(200.5, 76, z - 2, 96, 2, 'teal2')
    for (let i = 0; i < 12; i++)
      scene.left(
        200.6,
        78 + i * 7.9,
        z,
        5.6,
        9 + ((i * 3 + row * 5) % 4) * 1.4,
        GOODS[(i + row * 5) % 12],
      )
  }
  scene.left(200.2, 192, 0, 56, 82, 'teal3')
  scene.left(200.4, 196, 0, 23, 78, 'glass')
  scene.left(200.4, 221, 0, 23, 78, 'glass')
  for (const x of [215, 223]) scene.left(200.6, x, 32, 2, 16, 'teal2')
  scene.top(190, 201, 0.4, 60, 20, 'teal3')
  scene.top(194, 204, 0.5, 52, 14, 'teal2')
}

function awning(scene: Drawing) {
  const stripes = 14
  const width = 190 / stripes
  for (let i = 0; i < stripes; i++) {
    const x = 63 + i * width
    scene.face(
      [
        [x, 200, 104],
        [x + width, 200, 104],
        [x + width, 230, 86],
        [x, 230, 86],
      ],
      i % 2 ? 'white1' : 'teal2',
    )
    // The rounded edge that hangs down.
    scene.onLeft([x, 230, 86], `M0 0H${width}V6a${width / 2} 5 0 0 1-${width} 0z`, {
      fill: i % 2 ? 'white3' : 'teal3',
    })
  }
  scene.face(
    [
      [253, 200, 104],
      [253, 230, 86],
      [253, 200, 86],
    ],
    'teal3',
  )
}

function draw() {
  const scene = new Drawing()

  // The ground: grass, pavement and road on one slab.
  scene.box(0, 0, -14, 320, 320, 14, ['mint', 'teal1', 'teal2'])
  scene.top(0, 0, 0.1, 320, 226, 'white1', 0.72)
  scene.top(0, 226, 0, 320, 36, 'white2')
  for (let i = 1; i < 10; i++)
    scene.line(
      [
        [i * 32, 226, 0],
        [i * 32, 262, 0],
      ],
      'white3',
      1,
    )
  scene.top(0, 262, 0, 320, 58, 'ink', 0.72)
  for (let i = 0; i < 6; i++) scene.top(12 + i * 54, 289, 0.1, 28, 4, 'white1', 0.85)

  tree(scene, 28, 44, 1.05)
  tree(scene, 28, 132, 0.9)
  tree(scene, 296, 40, 1)

  // The building with its roof.
  scene.shadow(56, 48, 226, 176)
  scene.box(56, 40, 0, 206, 160, 118, WHITE_BOX)
  scene.box(56, 40, 118, 206, 160, 8, ['white1', 'teal2', 'teal3'])
  scene.top(64, 48, 126.2, 190, 144, 'white3')
  scene.box(78, 62, 126, 46, 34, 20, WHITE_BOX)
  for (let i = 0; i < 3; i++) scene.left(96.2, 83 + i * 13, 130, 8, 12, 'line')
  scene.box(150, 60, 126, 30, 30, 12, WHITE_BOX)

  sideWindow(scene)
  front(scene)
  awning(scene)

  // The sign above the awning.
  const sign = [160, 201, 134] as const
  const board = 'M-30-20h60a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8h-60a8 8 0 0 1-8-8v-24a8 8 0 0 1 8-8z'
  scene.onLeft(sign, board, { fill: 'teal2', stroke: 'ink', width: 3 })
  scene.onLeft(sign, CART, { stroke: 'white1', width: 2 })

  crate(scene, 70, 'viz-8')
  crate(scene, 106, 'viz-4')
  crate(scene, 142, 'viz-6')

  // A street lamp and the delivery van.
  scene.box(8, 240, 0, 4, 4, 92, TEAL_BOX)
  scene.box(8, 240, 92, 26, 4, 4, TEAL_BOX)
  scene.ball(31, 242, 89, 5, 'amber', 0.6)
  van(scene, 60, 268)

  plant(scene, 178, 206)
  plant(scene, 252, 206)
  scene.box(286, 96, 0, 22, 22, 18, CARD_BOX)
  scene.box(286, 122, 0, 22, 22, 22, CARD_BOX)
  scene.box(288, 106, 20, 17, 17, 14, CARD_BOX)
  tree(scene, 298, 206, 0.95)

  return scene.shapes
}

/**
 * The corner shop on the sign-in page: by day in the light theme, with lit windows in the dark
 * one. Decoration only. It is a file of its own, which phones do not load.
 */
export default function ShopScene() {
  return (
    <svg
      viewBox="-284 -112 568 456"
      aria-hidden="true"
      focusable="false"
      style={paintStyle}
      className="h-auto max-h-full w-full max-w-2xl [--day:100%] [--sun:100%] dark:[--day:66%] dark:[--sun:0%]"
    >
      {draw()}
    </svg>
  )
}
