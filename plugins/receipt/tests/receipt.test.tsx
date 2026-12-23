// Named .tsx because `node --test` at the repository root would run a .test.ts file and fail on it.
import { describe, expect, test } from 'claude-code/testing'

import { priceRequest } from '../hooks/prices'
import {
  addCompaction,
  addLoopRequest,
  addRequest,
  describePending,
  emptyTally,
  explainRebuild,
  formatDuration,
  formatPause,
  formatTokens,
  formatUsd,
  pickLimit,
  writeReceipt,
} from '../hooks/receipt'
import type { AgentCost, Reading, Tally } from '../hooks/receipt'

const OPUS = 'claude-opus-5-6'
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const usage = (read: number, written: number, output: number, input = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
  ephemeral_1h_input_tokens: written,
})

const reading = (usd: number, agents: Record<string, AgentCost> = {}, more: Partial<Reading> = {}): Reading => ({
  usd,
  agents: new Map(Object.entries(agents)),
  ...more,
})

const spent = (parts: Partial<Tally>): Tally => ({ ...emptyTally(), ...parts })

const write = (since: Reading, now: Reading, tally: Tally, isTotal?: boolean) => {
  const receipt = writeReceipt({ since, tally }, now, isTotal)

  return receipt && [receipt.sum, receipt.split].filter(words => words !== undefined).join(' · ')
}

const weekly = (percentUsed: number, resetsAt = '2026-12-30T01:00:00.000Z') => ({
  kind: 'seven_day',
  percentUsed,
  resetsAt,
})

describe('a request at list prices', () => {
  test('is split by what it paid for', () => {
    // Opus 5.6, per million: input $4, 1-hour write $8, cache read $0.20, output $20.
    expect(priceRequest(usage(1_000_000, 100_000, 10_000, 5_000), OPUS, 0)).toEqual({
      history: 0.2,
      newText: 0.82,
      answer: 0.2,
      rebuild: 0,
    })
  })

  test('counts as a rebuild what the cache held and did not serve', () => {
    // 400k were cached, 100k came back: 300k of the 400k written are paid for again.
    const parts = priceRequest(usage(100_000, 400_000, 0), OPUS, 400_000)
    expect(parts?.rebuild.toFixed(4)).toBe('2.4000')
    expect(parts?.newText.toFixed(4)).toBe('0.8000')
  })

  test('takes the prices of the model that answered, however its id is spelled', () => {
    const answer = (model: string) => priceRequest(usage(0, 0, 1_000_000), model, 0)?.answer
    expect(answer('claude-opus-5-6[1m]')).toBe(20)
    expect(answer('us.anthropic.claude-opus-5-6-v1:0')).toBe(20)
    expect(answer('claude-haiku-4-5-20251001')).toBe(5)
    expect(answer('claude-opus-5-20260401')).toBe(25)
  })

  test('has no split for a model that is not listed', () => {
    expect(priceRequest(usage(0, 0, 1), 'claude-opus-7-1', 0)).toBeUndefined()
    expect(priceRequest(usage(0, 0, 1), 'some-other-model', 0)).toBeUndefined()
  })
})

describe('the line', () => {
  test('an ordinary answer: the sum and its parts', () => {
    const tally = spent({ answer: 0.92, history: 0.7, newText: 0.38 })
    expect(write(reading(10), reading(12), tally)).toBe('≈$2.00 · answer 46%, history 35%, new text 19%')
  })

  test('an answer made by agents names them', () => {
    const agents = {
      a: { type: 'Explore', usd: 2.7 },
      b: { type: 'general-purpose', usd: 2.1 },
      c: { type: 'Plan', usd: 0.9 },
      d: { type: 'code-reviewer', usd: 0.6 },
      e: { type: 'test-runner', usd: 0.5 },
    }
    const tally = spent({ history: 1.8, newText: 0.8, answer: 0.6 })
    expect(write(reading(0), reading(10, agents), tally)).toBe(
      '≈$10.00 · agents 68%: Explore 27%, general-purpose 21%, others 20% · history 18% · rest 14%',
    )
  })

  test('an answer after a pause says how long it was', () => {
    const tally = spent({
      rebuild: 3.5,
      rebuildCause: 'the chat sat idle for 3h',
      history: 1,
      newText: 0.25,
      answer: 0.25,
    })
    expect(write(reading(0), reading(5), tally)).toBe(
      '≈$5.00 · cache rebuild 70%: the chat sat idle for 3h · history 20% · rest 10%',
    )
  })

  test('an answer in a large chat says how large it is', () => {
    const tally = spent({ history: 13.6, answer: 3.2, newText: 3.2 })
    expect(write(reading(0), reading(20, {}, { tokens: 800_000 }), tally)).toBe(
      '≈$20.00 · history 68%: the chat grew to 800k tokens · answer 16% · new text 16%',
    )
  })

  test('the one for all of the background work says so', () => {
    const agents = { a: { type: 'Explore', usd: 3 } }
    expect(write(reading(0), reading(4, agents), spent({ answer: 1 }), true)).toBe(
      '≈$4.00 in all · agents 75%: Explore · answer 25%',
    )
  })

  test('one kind of agent is counted, not split', () => {
    const agents = { a: { type: 'Explore', usd: 2 }, b: { type: 'Explore', usd: 1 } }
    expect(write(reading(0), reading(3.3, agents), spent({ answer: 0.3 }))).toBe(
      '≈$3.30 · agents 91%: Explore ×2 · rest 9%',
    )
  })

  test('a cheap answer is a sum alone, and nothing spent is no line', () => {
    expect(write(reading(1), reading(1.03), spent({ answer: 0.03 }))).toBe('≈$0.03')
    expect(write(reading(1), reading(1.004), spent({ answer: 0.004 }))).toBe('<$0.01')
    expect(write(reading(1), reading(1), emptyTally())).toBeUndefined()
  })

  test('only what an agent spent since the last receipt counts', () => {
    const before = reading(5, { a: { type: 'Explore', usd: 4 } })
    const after = reading(6, { a: { type: 'Explore', usd: 4.5 } })
    expect(write(before, after, spent({ answer: 0.5 }))).toBe('≈$1.00 · agents 50%: Explore · answer 50%')
  })

  test('loops no list names are agents too: background work', () => {
    const tally = spent({ answer: 0.5 })
    addLoopRequest(tally, 'w1', usage(0, 0, 50_000), OPUS)
    addLoopRequest(tally, 'w2', usage(0, 0, 25_000), OPUS)
    addLoopRequest(tally, 'listed', usage(0, 0, 900_000), OPUS)
    const after = reading(3, { listed: { type: 'Plan', usd: 1 } })
    expect(write(reading(0), after, tally)).toBe(
      '≈$3.00 · agents 83%: background work 50%, Plan 33% · answer 17%',
    )
  })

  test('a surcharge or a discount keeps the proportions and follows the real total', () => {
    const tally = spent({ answer: 0.5, history: 0.5 })
    expect(write(reading(0), reading(2), tally)).toBe('≈$2.00 · history 50%, answer 50%')
    expect(write(reading(0), reading(0.8), tally)).toBe('≈$0.80 · history 50%, answer 50%')
  })

  test('a model without a known price: the agents still count, the rest stays whole', () => {
    const tally = emptyTally()
    addRequest(tally, usage(500_000, 0, 1_000), 'claude-opus-7-1', 0)
    expect(write(reading(0), reading(2), tally)).toBe('≈$2.00')
    const agents = { a: { type: 'Explore', usd: 1.2 } }
    expect(write(reading(0), reading(2, agents), tally)).toBe('≈$2.00 · agents 60%: Explore · rest 40%')
  })

  test('an agent on a model without a known price does not spoil the split of the chat', () => {
    const tally = spent({ answer: 0.4, history: 0.4 })
    addLoopRequest(tally, 'a', usage(0, 0, 1_000), 'claude-opus-7-1')
    const agents = { a: { type: 'Explore', usd: 1.2 } }
    expect(write(reading(0), reading(2, agents), tally)).toBe(
      '≈$2.00 · agents 60%: Explore · history 20% · answer 20%',
    )
    // The same loop unlisted: nobody knows its cost, so there is no split to show.
    expect(write(reading(0), reading(2), tally)).toBe('≈$2.00')
  })

  test('a compaction between two answers shows up in the next one', () => {
    const tally = emptyTally()
    addCompaction(tally, usage(500_000, 0, 5_000), OPUS)
    addRequest(tally, usage(0, 0, 10_000), OPUS, 0)
    expect(write(reading(0), reading(0.4), tally)).toBe('≈$0.40 · answer 50%, compaction 50%')
  })
})

describe('the limit', () => {
  const line = (before: Partial<Reading>, after: Partial<Reading>) =>
    write(reading(0, {}, before), reading(0.05, {}, after), emptyTally())

  test('is left out for an account that reports none', () => {
    expect(pickLimit([])).toBeUndefined()
    expect(line({}, {})).toBe('≈$0.05')
  })

  test('is the weekly one where there is no 5-hour one', () => {
    expect(pickLimit([weekly(8)])?.kind).toBe('seven_day')
    expect(line({ limit: weekly(8) }, { limit: weekly(8.3) })).toBe('≈$0.05 · 7d +0.3%')
  })

  test('is the 5-hour one where both are reported', () => {
    const both = [weekly(8), { kind: 'five_hour', percentUsed: 40 }]
    expect(pickLimit(both)?.kind).toBe('five_hour')
  })

  test('says nothing when it did not move, or started over in between', () => {
    expect(line({ limit: weekly(8) }, { limit: weekly(8) })).toBe('≈$0.05')
    expect(line({ limit: weekly(8) }, { limit: weekly(9, '2027-01-06T01:00:00.000Z') })).toBe('≈$0.05')
  })
})

describe('why the cache was written again', () => {
  const cache = (lastMissCauses: ('model_changed' | 'likely_server_side' | 'unknown')[], ttl: '5m' | '1h' = '1h') => ({
    isWarm: true,
    ttl,
    lastMissCauses,
  })

  test('a pause longer than the cache lives', () => {
    expect(explainRebuild(cache([]), 16 * HOUR)).toBe('the chat sat idle for 16h')
    expect(explainRebuild(cache([], '5m'), 6 * MINUTE)).toBe('the chat sat idle for 6m')
  })

  test('else what Claude Code found, the server among them', () => {
    expect(explainRebuild(cache(['model_changed']), MINUTE)).toBe('the model was switched')
    expect(explainRebuild(cache(['likely_server_side']), MINUTE)).toBe(
      'nothing changed here, the server likely dropped it',
    )
  })

  test('else nothing, rather than a guess', () => {
    expect(explainRebuild(cache(['unknown']), MINUTE)).toBeUndefined()
    expect(explainRebuild(undefined, MINUTE)).toBeUndefined()
  })
})

test('what an answer waits for: agents and workflows, but no shell', () => {
  const [agent, workflow, shell] = [{ type: 'subagent' }, { type: 'workflow' }, { type: 'shell' }]
  expect(describePending([agent])).toBe('waiting for 1 background agent')
  expect(describePending([agent, shell, agent, workflow])).toBe('waiting for 2 background agents and 1 workflow')
  expect(describePending([shell])).toBeUndefined()
  expect(describePending([])).toBeUndefined()
})

test('figures read short', () => {
  expect(formatUsd(0.004)).toBe('<$0.01')
  expect(formatUsd(207.128)).toBe('≈$207.13')
  expect(formatTokens(640_000)).toBe('640k')
  expect(formatTokens(1_250_000)).toBe('1.3M')
  expect(formatDuration(1_975)).toBe('1s')
  expect(formatDuration(64_000)).toBe('1m 4s')
  expect(formatDuration(117 * MINUTE)).toBe('1h 57m')
  expect(formatPause(62 * MINUTE)).toBe('62m')
  expect(formatPause(15.8 * HOUR)).toBe('16h')
  expect(formatPause(392.6 * HOUR)).toBe('16d')
})
