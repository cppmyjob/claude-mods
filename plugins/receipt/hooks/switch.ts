/** What stands under an answer: everything, the time and the sum, or Claude Code's own line. */
export const MODES = ['full', 'short', 'off'] as const

export type Mode = (typeof MODES)[number]

// Of the chords that start with ctrl+x, one that Claude Code itself leaves free.
export const SWITCH_KEY = 'ctrl+x v'

export const parseMode = (value: unknown): Mode | undefined => MODES.find(mode => mode === value)

export const modeAfter = (mode: Mode): Mode => MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? 'full'

const RESET = '\x1b[0m'
const dim = (text: string) => `\x1b[2m${text}${RESET}`

// Colors, and links with either of their two endings.
const ESCAPES = /\x1b\[[0-9;]*m|\x1b\]8;.*?(?:\x07|\x1b\\)/g

const widthOf = (text: string): number => [...text.replace(ESCAPES, '')].length

// Cells kept free between the switch and what stands at its right.
const MIN_GAP = 2

/**
 * Adds the switch to the status line. A line with a right part has a gap in the middle: the switch
 * goes at the gap's start, so nothing else moves. Without its key where only that fits, and on a
 * row of its own where nothing does.
 */
export const addSwitch = (statusLine: string | null, columns: number, mode: Mode): string => {
  const name = `${dim('receipt ')}${mode}`
  const labels = [`${name}${dim(` (${SWITCH_KEY})`)}`, name] as const
  if (statusLine === null || widthOf(statusLine) === 0) {
    return labels[0]
  }

  const [row = '', ...others] = statusLine.split('\n')
  const [gap] = [...row.matchAll(/ {8,}/g)].sort((a, b) => b[0].length - a[0].length)
  for (const label of labels) {
    if (gap === undefined) {
      const longer = `${row}${dim(' · ')}${label}`
      if (widthOf(longer) <= columns) {
        return [longer, ...others].join('\n')
      }

      continue
    }

    const left = row.slice(0, gap.index)
    const added = `${widthOf(left) === 0 ? '' : dim(' · ')}${label}`
    const free = gap[0].length - widthOf(added)
    if (free >= MIN_GAP) {
      return [`${left}${added}${' '.repeat(free)}${row.slice(gap.index + gap[0].length)}`, ...others].join('\n')
    }
  }

  return `${statusLine}\n${labels[0]}`
}
