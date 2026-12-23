/** The first letters of the first two names. A Thai vowel written in front is not a first letter. */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.replace(/^[เแโใไ]/, '').charAt(0))
    .join('')
    .toUpperCase()
}
