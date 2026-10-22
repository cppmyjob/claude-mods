import { describe, expect, mock, test } from 'claude-code/testing'

import { contextColor, formatFooter, formatTokens, resolveEffort, settingsEffortFor } from '../hooks/format'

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

  test('the context color is a traffic light on the fill', () => {
    expect(contextColor(undefined)).toBe('subtle')
    expect(contextColor(49)).toBe('success')
    expect(contextColor(50)).toBe('warning')
    expect(contextColor(79)).toBe('warning')
    expect(contextColor(80)).toBe('error')
  })

  test('the request effort wins until the model or its setting changes after it', () => {
    const step = { effort: 'high', model: 'claude-opus-5-5', settingsEffort: 'xhigh' }
    expect(resolveEffort('xhigh', step, 'claude-opus-5-5')).toBe('high')
    expect(resolveEffort('low', step, 'claude-opus-5-5')).toBe('low')
    expect(resolveEffort('xhigh', step, 'claude-sonnet-5-5')).toBe('xhigh')
    expect(resolveEffort(undefined, step, 'claude-sonnet-5-5')).toBe(undefined)
    expect(resolveEffort(undefined, undefined, 'claude-opus-5-5')).toBe(undefined)
    expect(resolveEffort(undefined, { ...step, effort: 'max' }, 'claude-opus-5-5')).toBe('max')
  })

  test('the model picker effort beats the top-level one', () => {
    const settings = {
      effortLevel: 'xhigh',
      modelSettings: { 'claude-opus-5-5': { effortLevel: 'low' }, 'claude-fable-5-1': {} },
    }
    expect(settingsEffortFor(settings, 'claude-opus-5-5')).toBe('low')
    expect(settingsEffortFor(settings, 'claude-opus-5-5[1m]')).toBe('low')
    expect(settingsEffortFor(settings, 'claude-fable-5-1')).toBe('xhigh')
    expect(settingsEffortFor(settings, 'claude-haiku-5-5')).toBe('xhigh')
    expect(settingsEffortFor({}, 'claude-opus-5-5')).toBe(undefined)
  })
})

test('the footer follows the session on every surface it is drawn on', async ($, on) => {
  const clock = mock.clock(on)
  let model = 'claude-opus-5-5'
  let percent = 23
  let pickedEffort = 'xhigh'

  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: model }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: percent * 10_000, window: 1_000_000, percent },
      rateLimits: [],
    },
  }))
  on('settings.read', () => ({
    value: { effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: pickedEffort } } },
  }))
  on('ui.status', ($, e) => ({ value: undefined }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'footer-info',
      surface,
      component: 'SessionMode',
      props: { modes: ['focus'] },
    })

    expect((await ui.find({ type: 'Text', text: /^focus · $/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^xhigh$/ }))?.props.color).toBe('permission')
    expect((await ui.find({ type: 'Text', text: /^230k\/1M/ }))?.props.color).toBe('success')
    expect(await ui.find({ type: 'Text', text: /^claude-opus-5-5$/ })).toBeDefined()

    await ui.unmount()
  }

  // alt+p writes the picked effort under modelSettings; the footer follows within a tick.
  pickedEffort = 'low'
  await clock.advance(2000)
  const picked = await $.ui.mount({
    plugin: 'footer-info',
    surface: 'terminal',
    component: 'SessionMode',
    props: { modes: [] },
  })
  expect(await picked.find({ type: 'Text', text: /^low$/ })).toBeDefined()
  await picked.unmount()

  model = 'claude-sonnet-5-5'
  percent = 85
  await clock.advance(2000)

  const ui = await $.ui.mount({
    plugin: 'footer-info',
    surface: 'terminal',
    component: 'SessionMode',
    props: { modes: [] },
  })
  expect(await ui.find({ type: 'Text', text: /^claude-sonnet-5-5$/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^850k\/1M/ }))?.props.color).toBe('error')
  expect(await ui.find({ type: 'Text', text: /focus/ })).toBeUndefined()
  await ui.unmount()
})
