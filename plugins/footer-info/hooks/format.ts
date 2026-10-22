import type { Color } from 'claude-code'

import type { Effort, FooterFacts } from '../types'

// The effort the main loop last sent, and the model and settings value it was sent under.
export type StepEffort = {
  effort?: Effort
  model?: string
  settingsEffort: unknown
}

// One run of the footer line; colors are theme keys, so they follow the person's theme.
export type Segment = {
  text: string
  color?: Color
  bold?: boolean
  dim?: boolean
}

const MODEL_COLOR: Color = 'claude'
const EFFORT_COLOR: Color = 'permission'

const isEffort = (value: unknown): value is Effort =>
  (typeof value === 'string' && value !== '') || typeof value === 'number'

const isTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

// The model picker (alt+p) keeps effort per model under modelSettings; the top-level
// effortLevel is the fallback for a model without an entry of its own.
export const settingsEffortFor = (settings: Readonly<Record<string, unknown>>, model: string): unknown => {
  const perModel = settings.modelSettings
  if (isTable(perModel)) {
    const entry = perModel[model] ?? perModel[model.replace(/\[[^\]]*\]$/, '')]
    if (isTable(entry) && entry.effortLevel !== undefined) {
      return entry.effortLevel
    }
  }

  return settings.effortLevel
}

// A request's own effort is the truth (it carries any silent downgrade), until the
// model or its setting changes after it: then the setting is what the next request sends.
export const resolveEffort = (
  settingsEffort: unknown,
  step: StepEffort | undefined,
  model?: string,
): Effort | undefined => {
  const isSameModel = step !== undefined && step.model === model
  if (isSameModel && isEffort(step.effort) && step.settingsEffort === settingsEffort) {
    return step.effort
  }

  if (isEffort(settingsEffort)) {
    return settingsEffort
  }

  return isSameModel ? step.effort : undefined
}

export const formatTokens = (n: number): string => {
  if (n >= 1_000_000) {
    return `${Math.round(n / 100_000) / 10}M`
  }

  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}k`
  }

  return String(n)
}

// Traffic light on the window's fill: the closer to full, the sooner a compaction.
export const contextColor = (percent: number | undefined): Color => {
  if (percent === undefined) {
    return 'subtle'
  }

  if (percent >= 80) {
    return 'error'
  }

  return percent >= 50 ? 'warning' : 'success'
}

export const footerSegments = (facts: FooterFacts): Segment[] => {
  const separator: Segment = { text: ' · ', dim: true }
  const segments: Segment[] = [{ text: facts.model, color: MODEL_COLOR, bold: true }]

  if (facts.effort !== undefined) {
    segments.push(separator, { text: 'effort ', dim: true }, { text: String(facts.effort), color: EFFORT_COLOR })
  }

  if (facts.window !== undefined && facts.window > 0) {
    const used = facts.tokens === undefined ? '-' : formatTokens(facts.tokens)
    const percent = facts.percent === undefined ? '' : ` (${facts.percent}%)`
    segments.push(separator, { text: 'ctx ', dim: true }, {
      text: `${used}/${formatTokens(facts.window)}${percent}`,
      color: contextColor(facts.percent),
    })
  }

  return segments
}

export const formatFooter = (facts: FooterFacts): string =>
  footerSegments(facts)
    .map(segment => segment.text)
    .join('')
