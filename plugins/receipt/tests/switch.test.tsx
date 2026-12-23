// Named .tsx because `node --test` at the repository root would run a .test.ts file and fail on it.
import { describe, expect, test } from 'claude-code/testing'

import { addSwitch, modeAfter, parseMode } from '../hooks/switch'

const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')

// The status line of this repository: a left part, a gap, a right part.
const LEFT = '\x1b[2m7d \x1b[0m\x1b[38;2;78;186;101m9%\x1b[0m\x1b[2m · \x1b[0m\x1b[2mcache \x1b[0m59m'
const RIGHT = '\x1b[1mclaude-opus-5-6\x1b[0m\x1b[2m · \x1b[0meffort max'
const line = (gap: number) => `${LEFT}${' '.repeat(gap)}${RIGHT}`

describe('the switch in the status line', () => {
  test('stands at the start of the gap and moves nothing', () => {
    const before = plain(line(60))
    const after = plain(addSwitch(line(60), 120, 'full'))
    expect(after).toMatch(/^7d 9% · cache 59m · receipt full \(ctrl\+x v\) +claude-opus-5-6 · effort max$/)
    expect(after.length).toBe(before.length)
    expect(after.indexOf('claude-opus')).toBe(before.indexOf('claude-opus'))
  })

  test('leaves its key out where the gap is short, and takes its own row where it is shorter still', () => {
    expect(plain(addSwitch(line(20), 80, 'full'))).toMatch(/cache 59m · receipt full +claude-opus/)
    expect(plain(addSwitch(line(9), 69, 'full'))).toBe(`${plain(line(9))}\nreceipt full (ctrl+x v)`)
  })

  test('goes first on a line with a right part alone', () => {
    const rightOnly = `\x1b[0m${' '.repeat(60)}${RIGHT}`
    expect(plain(addSwitch(rightOnly, 120, 'short'))).toMatch(/^receipt short \(ctrl\+x v\) +claude-opus/)
  })

  test('goes last on a line without a gap, where there is room', () => {
    expect(plain(addSwitch('main · clean', 80, 'off'))).toBe('main · clean · receipt off (ctrl+x v)')
    expect(plain(addSwitch('main · clean', 30, 'off'))).toBe('main · clean · receipt off')
    expect(plain(addSwitch('main · clean', 20, 'off'))).toBe('main · clean\nreceipt off (ctrl+x v)')
  })

  test('stands alone without a status line, and keeps the other rows of a tall one', () => {
    expect(plain(addSwitch(null, 80, 'full'))).toBe('receipt full (ctrl+x v)')
    expect(plain(addSwitch('one\ntwo', 80, 'full'))).toBe('one · receipt full (ctrl+x v)\ntwo')
  })

  test('counts a link by its words', () => {
    const link = '\x1b]8;;https://example.com/a/long/address\x1b\\PR 12\x1b]8;;\x1b\\'
    expect(addSwitch(link, 34, 'full').startsWith(link)).toBe(true)
    expect(plain(addSwitch(link, 34, 'full')).endsWith('PR 12\x1b]8;;\x1b\\ · receipt full (ctrl+x v)')).toBe(true)
  })
})

test('the modes go round, and anything else is no mode', () => {
  expect([modeAfter('full'), modeAfter('short'), modeAfter('off')]).toEqual(['short', 'off', 'full'])
  expect(parseMode('short')).toBe('short')
  expect(parseMode('loud')).toBeUndefined()
  expect(parseMode(undefined)).toBeUndefined()
})
