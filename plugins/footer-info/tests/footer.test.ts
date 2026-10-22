import { describe, expect, mock, test } from 'claude-code/testing'

import { formatFooter, formatTokens, resolveEffort } from '../hooks/format'

describe('format', () => {
  test('tokens read as k and M', () => {
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(45_400)).toBe('45k')
    expect(formatTokens(200_000)).toBe('200k')
    expect(formatTokens(1_000_000)).toBe('1M')
    expect(formatTokens(1_250_000)).toBe('1.3M')
  })

  test('the line names model, effort and context', () => {
    expect(
      formatFooter({ model: 'Opus 5.5', effort: 'xhigh', tokens: 45_000, window: 200_000, percent: 23 }),
    ).toBe('Opus 5.5 · effort xhigh · ctx 45k/200k (23%)')
  })

  test('before the first response the context reads as a dash', () => {
    expect(formatFooter({ model: 'Opus 5.5', window: 1_000_000 })).toBe('Opus 5.5 · ctx -/1M')
  })

  test('the request effort wins until the setting changes after it', () => {
    const step = { effort: 'high', settingsEffort: 'xhigh' }
    expect(resolveEffort('xhigh', step)).toBe('high')
    expect(resolveEffort('low', step)).toBe('low')
    expect(resolveEffort(undefined, undefined)).toBe(undefined)
    expect(resolveEffort(undefined, { effort: 'max', settingsEffort: 'xhigh' })).toBe('max')
  })
})

test('the status line follows the session', async ($, on) => {
  const clock = mock.clock(on)
  let model = 'Opus 5.5'
  const statuses: (string | undefined)[] = []

  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: model }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 45_000, window: 200_000, percent: 23 },
      rateLimits: [],
    },
  }))
  on('settings.read', () => ({ value: { effortLevel: 'xhigh' } }))
  on('ui.status', ($, e, next) => {
    statuses.push(e.text)

    return next(e)
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(statuses.at(-1)).toBe('Opus 5.5 · effort xhigh · ctx 45k/200k (23%)')

  model = 'Sonnet 5.5'
  await clock.advance(2000)
  expect(statuses.at(-1)).toBe('Sonnet 5.5 · effort xhigh · ctx 45k/200k (23%)')

  // An unchanged line is not pinned again.
  const count = statuses.length
  await clock.advance(2000)
  expect(statuses.length).toBe(count)
})
