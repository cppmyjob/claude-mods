import type { PromptCacheMissCause, SessionPromptCache, SessionRateLimit } from 'claude-code'

import { priceRequest, rewrittenTokens } from './prices'
import type { Usage } from './prices'

// A part under this share of the cost goes into "rest".
const SHOWN_SHARE = 10

// The largest part says why it is so large once it took half of an answer worth a dollar.
const CULPRIT_SHARE = 50
const CULPRIT_USD = 1

// Under ten cents the sum is all there is to say.
const SPLIT_USD = 0.1

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** What was spent since a reading of the meters, at list prices; NaN where a price is not known. */
export type Tally = {
  history: number
  newText: number
  answer: number
  rebuild: number
  compaction: number
  // By id, the loops no agent list names: a workflow's agents, Claude Code's own background work.
  loops: Map<string, number>
  // The largest rebuild of the cache, and why it happened.
  rebuiltTokens: number
  rebuildCause?: string
}

export type AgentCost = { type: string; usd: number }

/** Claude Code's own meters at one moment. */
export type Reading = {
  usd: number
  tokens?: number
  limit?: SessionRateLimit
  agents: ReadonlyMap<string, AgentCost>
}

/** Runs from a reading of the meters and lists what was spent since. */
export type Bill = { since: Reading; tally: Tally }

type Part = { name: string; usd: number; detail?: string }

export const emptyTally = (): Tally => ({
  history: 0,
  newText: 0,
  answer: 0,
  rebuild: 0,
  compaction: 0,
  loops: new Map(),
  rebuiltTokens: 0,
})

export const openBill = (since: Reading): Bill => ({ since, tally: emptyTally() })

const add = (values: Iterable<number>): number => [...values].reduce((total, value) => total + value, 0)

/**
 * Adds a request of the main chat. `cached` is how many tokens its cache held before it, `cause` why
 * some of them had to be written again.
 */
export const addRequest = (tally: Tally, usage: Usage, model: string, cached: number, cause?: string): void => {
  const spent = priceRequest(usage, model, cached)
  tally.history += spent?.history ?? Number.NaN
  tally.newText += spent?.newText ?? Number.NaN
  tally.answer += spent?.answer ?? Number.NaN
  tally.rebuild += spent?.rebuild ?? Number.NaN

  const rewritten = rewrittenTokens(usage, cached)
  if (rewritten > tally.rebuiltTokens) {
    tally.rebuiltTokens = rewritten
    tally.rebuildCause = cause
  }
}

// NaN for a model without a known price: a sum with it in is unknown too.
const priceWhole = (usage: Usage, model: string): number => {
  const spent = priceRequest(usage, model, 0)

  return spent === undefined ? Number.NaN : add(Object.values(spent))
}

export const addLoopRequest = (tally: Tally, loop: string, usage: Usage, model: string): void => {
  tally.loops.set(loop, (tally.loops.get(loop) ?? 0) + priceWhole(usage, model))
}

export const addCompaction = (tally: Tally, usage: Usage, model: string): void => {
  tally.compaction += priceWhole(usage, model)
}

export const formatUsd = (usd: number): string => (usd < 0.01 ? '<$0.01' : `≈$${usd.toFixed(2)}`)

export const formatTokens = (tokens: number): string =>
  tokens >= 1_000_000 ? `${Math.round(tokens / 100_000) / 10}M` : `${Math.round(tokens / 1_000)}k`

/** As Claude Code's own closing line words it: `5s`, `1m 4s`. */
export const formatDuration = (ms: number): string => {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  if (minutes === 0) {
    return `${seconds}s`
  }

  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** The local time, in the system's own format. */
export const formatClock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

export const formatPause = (ms: number): string => {
  if (ms >= 2 * DAY) {
    return `${Math.round(ms / DAY)}d`
  }

  return ms >= 1.5 * HOUR ? `${Math.round(ms / HOUR)}h` : `${Math.round(ms / MINUTE)}m`
}

const CAUSES: Readonly<Partial<Record<PromptCacheMissCause, string>>> = {
  model_changed: 'the model was switched',
  effort_changed: 'the effort was switched',
  fast_mode_changed: 'fast mode was switched',
  tools_changed: 'the set of tools changed',
  system_prompt_changed: 'the system prompt changed',
  messages_rewritten: 'the history was rewritten',
  likely_server_side: 'nothing changed here, the server likely dropped it',
}

/** Why the cache had to be written again, where that is known. */
export const explainRebuild = (cache: SessionPromptCache | undefined, pauseMs: number): string | undefined => {
  const lifetime = cache?.ttl === '5m' ? 5 * MINUTE : HOUR
  if (pauseMs >= lifetime) {
    return `the chat sat idle for ${formatPause(pauseMs)}`
  }

  return cache?.lastMissCauses?.map(cause => CAUSES[cause]).find(words => words !== undefined)
}

const LIMITS = [
  { kind: 'five_hour', label: '5h' },
  { kind: 'seven_day', label: '7d' },
  { kind: 'spend_limit', label: 'limit' },
] as const

/** The shortest window the account reports: some have only a weekly one, some none at all. */
export const pickLimit = (limits: readonly SessionRateLimit[]): SessionRateLimit | undefined =>
  LIMITS.map(({ kind }) => limits.find(limit => limit.kind === kind)).find(limit => limit !== undefined)

const limitGrowth = (before?: SessionRateLimit, after?: SessionRateLimit): string[] => {
  // Another window, or a reset in between: the two figures do not compare.
  if (!before || !after || before.kind !== after.kind || before.resetsAt !== after.resetsAt) {
    return []
  }

  const grown = Math.round((after.percentUsed - before.percentUsed) * 10) / 10
  const label = LIMITS.find(({ kind }) => kind === after.kind)?.label

  return grown > 0 ? [`${label} +${grown}%`] : []
}

const spentByAgents = (before: Reading, after: Reading): AgentCost[] =>
  [...after.agents]
    .map(([id, { type, usd }]) => ({ type, usd: usd - (before.agents.get(id)?.usd ?? 0) }))
    .filter(({ usd }) => usd > 0)

const nameAgents = (agents: readonly AgentCost[], percentOf: (usd: number) => number): string | undefined => {
  const types = [...new Set(agents.map(agent => agent.type))]
    .map(type => ({ type, all: agents.filter(agent => agent.type === type) }))
    .map(({ type, all }) => ({ type, count: all.length, usd: add(all.map(agent => agent.usd)) }))
    .sort((a, b) => b.usd - a.usd)
  const [top, ...others] = types
  if (top === undefined || others.length === 0) {
    return top && top.count > 1 ? `${top.type} ×${top.count}` : top?.type
  }

  const named = types.slice(0, types.length === 3 ? 3 : 2)
  const unnamed = percentOf(add(agents.map(agent => agent.usd))) - add(named.map(({ usd }) => percentOf(usd)))

  return [
    ...named.map(({ type, usd }) => `${type} ${percentOf(usd)}%`),
    ...(types.length > named.length && unnamed > 0 ? [`others ${unnamed}%`] : []),
  ].join(', ')
}

/** What an answer still waits for, counted as Claude Code does: agents and workflows, not shells. */
export const describePending = (tasks: readonly { type: string }[]): string | undefined => {
  const count = (type: string, name: string) => {
    const found = tasks.filter(task => task.type === type).length

    return found === 0 ? [] : [`${found} ${name}${found === 1 ? '' : 's'}`]
  }
  const waitsFor = [...count('subagent', 'background agent'), ...count('workflow', 'workflow')]

  return waitsFor.length === 0 ? undefined : `waiting for ${waitsFor.join(' and ')}`
}

/** A bill in words, as the meters stand now: the sum and what it went on; undefined when nothing was. */
export const writeReceipt = (
  { since: before, tally }: Bill,
  after: Reading,
  isTotal = false,
): { sum: string; split?: string } | undefined => {
  const total = after.usd - before.usd
  if (total <= 0) {
    return undefined
  }

  const spent = `${formatUsd(total)}${isTotal ? ' in all' : ''}`
  const sum = [spent, ...limitGrowth(before.limit, after.limit)].join(' · ')
  if (total < SPLIT_USD) {
    return { sum }
  }

  // Claude Code prices each listed agent itself. List prices only divide what is left, and its
  // own total sets the scale: fast mode, a discount or a surcharge move every part alike.
  const listed = spentByAgents(before, after)
  const loops = [...tally.loops].filter(([id]) => !after.agents.has(id)).map(([, usd]) => usd)
  const priced = add([tally.history, tally.newText, tally.answer, tally.rebuild, tally.compaction, ...loops])
  const left = Math.max(0, total - add(listed.map(agent => agent.usd)))
  const isKnown = priced > 0
  const scale = isKnown ? left / priced : 0

  const percentOf = (usd: number) => Math.round((100 * usd) / total)
  const agents = [...listed, ...(isKnown ? loops : []).map(usd => ({ type: 'background work', usd: usd * scale }))]
  const parts: Part[] = [
    { name: 'agents', usd: add(agents.map(agent => agent.usd)), detail: nameAgents(agents, percentOf) },
    {
      name: 'history',
      usd: tally.history * scale,
      detail: after.tokens === undefined ? undefined : `the chat grew to ${formatTokens(after.tokens)} tokens`,
    },
    { name: 'cache rebuild', usd: tally.rebuild * scale, detail: tally.rebuildCause },
    { name: 'answer', usd: tally.answer * scale },
    { name: 'new text', usd: tally.newText * scale },
    { name: 'compaction', usd: tally.compaction * scale },
  ]

  const shown = parts.filter(part => percentOf(part.usd) >= SHOWN_SHARE).sort((a, b) => b.usd - a.usd)
  const [first] = shown
  if (first === undefined) {
    return { sum }
  }

  const isExplained = total >= CULPRIT_USD && percentOf(first.usd) >= CULPRIT_SHARE && first.detail !== undefined
  const rest = 100 - add(shown.map(part => percentOf(part.usd)))
  const words = shown.map(part => `${part.name} ${percentOf(part.usd)}%`)
  if (isExplained) {
    words[0] += `: ${first.detail}`
  }

  // A percent either way is rounding, not a part.
  if (rest > 1) {
    words.push(`rest ${rest}%`)
  }

  return { sum, split: words.join(isExplained ? ' · ' : ', ') }
}
