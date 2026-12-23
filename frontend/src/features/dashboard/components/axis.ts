/** Round amounts for the axis of a chart, from 0 up to one at or above `max`: 0, 500, 1000 ... */
export function axisSteps(max: number): number[] {
  if (max <= 0) return [0, 1]
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((size) => size >= rough)!
  const count = Math.ceil(max / step)
  // Whole multiples, not a running sum: 0.1 + 0.2 would not be 0.3.
  return Array.from({ length: count + 1 }, (_, index) => index * step)
}
