import { createElement, type CSSProperties, type ReactElement } from 'react'

// Small isometric drawings made of boxes. x runs to the lower right, y to the lower left and z
// up. Whatever is drawn later lies in front.

type Point = readonly [x: number, y: number, z: number]

const round = (value: number) => Math.round(value * 10) / 10

function at([x, y, z]: Point): [number, number] {
  return [round((x - y) * 0.866), round((x + y) * 0.5 - z)]
}

const WHITE = 'var(--sa-sidebar-text)'
const INK = 'var(--sa-sidebar-bg)'
const TEAL = 'var(--sa-sidebar-active-bg)'
const MINT = 'var(--sa-sidebar-accent)'
const AMBER = 'var(--sa-viz-4)'

const mix = (a: string, percent: number | string, b: string) =>
  `color-mix(in srgb, ${a} ${typeof percent === 'number' ? `${percent}%` : percent}, ${b})`

/** Darker at night: `--day` is 100% in the light theme and less in the dark one (`night`; the scene is darker still). */
const lit = (colour: string) => mix(colour, 'var(--day)', INK)

const CARDBOARD = mix(AMBER, 45, WHITE)

/**
 * The colours, made from the design tokens. The three numbers of a colour are the sides of a box:
 * 1 the top, 2 the side facing left, 3 the side facing right.
 */
const paints = {
  white1: lit(mix(WHITE, 97, INK)),
  white2: lit(mix(WHITE, 91, INK)),
  white3: lit(mix(WHITE, 79, INK)),
  teal1: lit(mix(TEAL, 45, MINT)),
  teal2: lit(TEAL),
  teal3: lit(mix(TEAL, 74, INK)),
  mint: lit(MINT),
  ink: INK,
  card1: lit(mix(CARDBOARD, 80, WHITE)),
  card2: lit(mix(CARDBOARD, 92, INK)),
  card3: lit(mix(CARDBOARD, 78, INK)),
  /** A light one on the drawing itself: a glow, a warning. */
  amber: AMBER,
  line: lit(mix(WHITE, 62, INK)),
  /** Window glass: pale by day, lit from inside at night. */
  glass: mix(mix(MINT, 38, WHITE), 'var(--sun)', mix(AMBER, 50, WHITE)),
  shade: mix(INK, 16, 'transparent'),
  ground: 'var(--sa-color-primary-soft)',
} as const

export type Paint = keyof typeof paints

/** For the `style` of the <svg>: the paints as custom properties, each written only once. */
export const paintStyle = Object.fromEntries(
  Object.entries(paints).map(([name, colour]) => [`--${name}`, colour]),
) as CSSProperties

/** For the `className` of the <svg>. Amounts of light, not colours. */
export const night = '[--day:100%] [--sun:100%] dark:[--day:82%] dark:[--sun:0%]'

/** A paint, or one of the chart colours for goods on a shelf. */
export type Fill = Paint | `viz-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`

const css = (fill: Fill) => (fill.startsWith('viz-') ? `var(--sa-${fill})` : `var(--${fill})`)

export type Sides = readonly [top: Fill, left: Fill, right: Fill]
export const WHITE_BOX: Sides = ['white1', 'white2', 'white3']
export const TEAL_BOX: Sides = ['teal1', 'teal2', 'teal3']
export const CARD_BOX: Sides = ['card1', 'card2', 'card3']

/** Collects the shapes of one drawing. */
export class Drawing {
  readonly shapes: ReactElement[] = []

  add(type: string, props: Record<string, unknown>) {
    this.shapes.push(createElement(type, { key: this.shapes.length, ...props }))
  }

  face(points: readonly Point[], fill: Fill, opacity?: number) {
    this.add('path', {
      d: `M${points.map((point) => at(point).join(' ')).join('L')}Z`,
      fill: css(fill),
      opacity,
    })
  }

  /** A flat, level rectangle. */
  top(x: number, y: number, z: number, w: number, d: number, fill: Fill, opacity?: number) {
    const corners: Point[] = [
      [x, y, z],
      [x + w, y, z],
      [x + w, y + d, z],
      [x, y + d, z],
    ]
    this.face(corners, fill, opacity)
  }

  /** An upright rectangle that faces left, at one y. */
  left(y: number, x: number, z: number, w: number, h: number, fill: Fill, opacity?: number) {
    const corners: Point[] = [
      [x, y, z],
      [x + w, y, z],
      [x + w, y, z + h],
      [x, y, z + h],
    ]
    this.face(corners, fill, opacity)
  }

  /** An upright rectangle that faces right, at one x. */
  right(x: number, y: number, z: number, d: number, h: number, fill: Fill, opacity?: number) {
    const corners: Point[] = [
      [x, y, z],
      [x, y + d, z],
      [x, y + d, z + h],
      [x, y, z + h],
    ]
    this.face(corners, fill, opacity)
  }

  box(x: number, y: number, z: number, w: number, d: number, h: number, sides: Sides) {
    this.right(x + w, y, z, d, h, sides[2])
    this.left(y + d, x, z, w, h, sides[1])
    this.top(x, y, z + h, w, d, sides[0])
  }

  shadow(x: number, y: number, w: number, d: number) {
    this.top(x, y, 0.2, w, d, 'shade')
  }

  line(points: readonly Point[], stroke: Fill, width: number, dash?: string) {
    this.add('path', {
      d: `M${points.map((point) => at(point).join(' ')).join('L')}`,
      fill: 'none',
      stroke: css(stroke),
      strokeWidth: width,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      strokeDasharray: dash,
    })
  }

  ball(x: number, y: number, z: number, r: number, fill: Fill, light = 0.35) {
    const [cx, cy] = at([x, y, z])
    this.add('circle', { cx, cy, r, fill: css(fill) })
    this.add('circle', {
      cx: round(cx - r * 0.28),
      cy: round(cy - r * 0.3),
      r: round(r * 0.5),
      fill: css('white1'),
      opacity: light,
    })
  }

  /** A path drawn flat (x to the right, y down) and laid on a side that faces left. */
  onLeft(point: Point, d: string, paint: { fill?: Fill; stroke?: Fill; width?: number }) {
    const [x, y] = at(point)
    this.add('path', {
      d,
      transform: `translate(${x} ${y}) matrix(.866 .5 0 1 0 0)`,
      fill: paint.fill ? css(paint.fill) : 'none',
      stroke: paint.stroke && css(paint.stroke),
      strokeWidth: paint.width,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    })
  }
}

/** A closed circle as path data, for `onLeft`. */
export const disc = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0z`

/** The cart of the app's logo, on a 24 by 24 field with its middle at 0 0. */
export const CART =
  'M-9.950-9.950h2l2.660 12.420a2 2 0 0 0 2 1.580h9.780a2 2 0 0 0 1.950-1.570l1.650-7.430H-6.880' +
  'M-5 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0M6 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0'
