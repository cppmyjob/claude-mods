import type { ModelUsage, TurnUsage } from 'claude-code'

// Dollars per million uncached input tokens, and what a cache read costs as a share of that:
// https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-23.
//
// These prices only split the main chat's cost into parts. The total and every agent's cost
// are Claude Code's own figures. A model that is not listed gets no split rather than a guess.
const PRICES: Readonly<Record<string, readonly [input: number, cacheRead: number]>> = {
  'fable-5-2': [8, 0.025],
  'fable-5-1': [10, 0.025],
  'fable-5': [10, 0.1],
  'mythos-5-2': [8, 0.025],
  'mythos-5-1': [10, 0.025],
  'mythos-5': [10, 0.1],
  'opus-5-6': [4, 0.05],
  'opus-5-5': [4, 0.05],
  'opus-5': [5, 0.1],
  'opus-4-8': [5, 0.1],
  'opus-4-7': [5, 0.1],
  'opus-4-6': [5, 0.1],
  'opus-4-5': [5, 0.1],
  'sonnet-5-6': [2, 0.05],
  'sonnet-5-5': [2, 0.05],
  'sonnet-5': [2, 0.1],
  'sonnet-4-6': [3, 0.1],
  // Prompts over 100k tokens cost five times this, in the same proportions.
  'haiku-5-5': [0.1, 0.1],
  'haiku-4-5': [1, 0.1],
}

// The same share of the uncached input price for every model above.
const WRITE_5M = 1.25
const WRITE_1H = 2
const OUTPUT = 5

// `claude-opus-5-6`, `claude-haiku-4-5-20251001`, `us.anthropic.claude-opus-5-6-v1:0`, ...
const MODEL_NAME = /(?:fable|mythos|opus|sonnet|haiku)-\d(?:-\d{1,2})?(?!\d)/

export type Usage = ModelUsage & Partial<Pick<TurnUsage, 'ephemeral_1h_input_tokens'>>

export type Spent = { history: number; newText: number; answer: number; rebuild: number }

/** Tokens the cache held before a request, did not serve, and had to be written again. */
export const rewrittenTokens = (usage: Usage, cached: number): number =>
  Math.min(Math.max(0, cached - usage.cache_read_input_tokens), usage.cache_creation_input_tokens)

/** What one request cost at list prices, by what it paid for; undefined for an unlisted model. */
export const priceRequest = (usage: Usage, model: string, cached: number): Spent | undefined => {
  const price = PRICES[MODEL_NAME.exec(model)?.[0] ?? '']
  if (price === undefined) {
    return undefined
  }

  const [input, cacheRead] = price
  const written = usage.cache_creation_input_tokens
  const writtenFor1h = usage.ephemeral_1h_input_tokens ?? 0
  const writing = writtenFor1h * WRITE_1H + (written - writtenFor1h) * WRITE_5M
  const rebuild = written === 0 ? 0 : (writing * rewrittenTokens(usage, cached)) / written
  const dollars = (tokens: number) => (tokens * input) / 1_000_000

  return {
    history: dollars(usage.cache_read_input_tokens * cacheRead),
    newText: dollars(writing - rebuild + usage.input_tokens),
    answer: dollars(usage.output_tokens * OUTPUT),
    rebuild: dollars(rebuild),
  }
}
