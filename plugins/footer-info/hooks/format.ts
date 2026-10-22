export type Effort = string | number

export type FooterFacts = {
  model: string
  effort?: Effort
  // Input tokens of the last response; absent until the live window's first response.
  tokens?: number
  window?: number
  percent?: number
}

// The effort the main loop last sent, and the settings value it was sent under.
export type StepEffort = {
  effort?: Effort
  settingsEffort: unknown
}

const isEffort = (value: unknown): value is Effort =>
  (typeof value === 'string' && value !== '') || typeof value === 'number'

// A request's own effort is the truth (it carries any silent downgrade), until the
// setting changes after it: then the new setting is what the next request will send.
export const resolveEffort = (
  settingsEffort: unknown,
  step: StepEffort | undefined,
): Effort | undefined => {
  if (step !== undefined && isEffort(step.effort) && step.settingsEffort === settingsEffort) {
    return step.effort
  }

  return isEffort(settingsEffort) ? settingsEffort : step?.effort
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

export const formatFooter = (facts: FooterFacts): string => {
  const parts = [facts.model]

  if (facts.effort !== undefined) {
    parts.push(`effort ${facts.effort}`)
  }

  if (facts.window !== undefined && facts.window > 0) {
    const used = facts.tokens === undefined ? '-' : formatTokens(facts.tokens)
    const percent = facts.percent === undefined ? '' : ` (${facts.percent}%)`
    parts.push(`ctx ${used}/${formatTokens(facts.window)}${percent}`)
  }

  return parts.join(' · ')
}
