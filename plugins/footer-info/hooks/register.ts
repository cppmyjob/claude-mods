import type { EngineInterface, Register } from 'claude-code'

import { formatFooter, resolveEffort } from './format'
import type { StepEffort } from './format'

// Catches /model and /effort between turns, and context growth inside a long turn.
const REFRESH_MS = 2000

// Module state: a reload starts it over, and the next refresh pins the line again.
const seen: {
  shown?: string
  settingsEffort?: unknown
  step?: StepEffort
  lastError?: string
} = {}

async function refresh($: EngineInterface): Promise<void> {
  try {
    const [model, usage, settings] = await Promise.all([
      $.session.model(),
      $.session.usage(),
      $.settings.read(),
    ])
    seen.settingsEffort = settings.effortLevel

    const text = formatFooter({
      model,
      effort: resolveEffort(seen.settingsEffort, seen.step),
      tokens: usage.context.tokens,
      window: usage.context.window,
      percent: usage.context.percent,
    })

    if (text !== seen.shown) {
      seen.shown = text
      $.ui.status(text)
    }
  } catch (error) {
    // A timer repeats every failure; say each distinct one once.
    const message = error instanceof Error ? error.message : String(error)
    if (message !== seen.lastError) {
      seen.lastError = message
      $.ui.log(`${$.plugin.name}: refresh failed: ${message}`, { to: 'debug' })
    }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await refresh($)
    $.clock.every(REFRESH_MS, () => void refresh($))

    return started
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      seen.step = { effort: e.effort, settingsEffort: seen.settingsEffort }
    }

    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    if (e.agentId === undefined) {
      await refresh($)
    }

    return completed
  })
}
