import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FooterFacts } from '../types'
import { footerSegments, resolveEffort, settingsEffortFor } from './format'
import type { StepEffort } from './format'

// Catches /model and /effort between turns, and context growth inside a long turn.
const REFRESH_MS = 2000

const facts = atom({ plugin: 'footer-info', key: 'facts' } as const, null)

// Module state: a reload starts it over, and the next refresh reads everything again.
const seen: {
  model?: string
  settingsEffort?: unknown
  step?: StepEffort
  lastError?: string
} = {}

const sameFacts = (a: FooterFacts | null, b: FooterFacts): boolean =>
  a !== null &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.tokens === b.tokens &&
  a.window === b.window &&
  a.percent === b.percent

async function refresh($: EngineInterface): Promise<void> {
  try {
    const [model, usage, settings] = await Promise.all([
      $.session.model(),
      $.session.usage(),
      $.settings.read(),
    ])
    seen.model = model
    seen.settingsEffort = settingsEffortFor(settings, model)

    const now: FooterFacts = {
      model,
      effort: resolveEffort(seen.settingsEffort, seen.step, model),
      tokens: usage.context.tokens,
      window: usage.context.window,
      percent: usage.context.percent,
    }

    // A write redraws the footer, so only a change is written.
    await update($, facts, previous => (sameFacts(previous, now) ? previous : now))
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
    // 0.1.0 pinned the line as a status entry; a reload over it must take it down.
    $.ui.status(undefined)
    await refresh($)
    $.clock.every(REFRESH_MS, () => void refresh($))

    return started
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      seen.step = { effort: e.effort, model: seen.model, settingsEffort: seen.settingsEffort }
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

  // The right end of the footer, on the row that shows the permission mode.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const current = await read($, facts)
    if (current === null) {
      return next(e)
    }

    const { Text } = $.ui.resolve(e)
    const modes = e.props.modes.join(' & ')

    return (
      <Text>
        {modes !== '' && <Text dimColor>{modes} · </Text>}
        {footerSegments(current).map(segment => (
          <Text color={segment.color} bold={segment.bold} dimColor={segment.dim}>
            {segment.text}
          </Text>
        ))}
      </Text>
    )
  })
}
