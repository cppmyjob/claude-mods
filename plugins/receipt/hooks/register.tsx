import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelUsage, Register } from 'claude-code'

import type { DrawnReceipt, ReplacedLine } from '../types'
import { rewrittenTokens } from './prices'
import {
  addCompaction,
  addLoopRequest,
  addRequest,
  describePending,
  explainRebuild,
  formatClock,
  formatDuration,
  formatTokens,
  openBill,
  pickLimit,
  writeReceipt,
} from './receipt'
import type { AgentCost, Bill, Reading } from './receipt'
import { addSwitch, modeAfter, MODES, parseMode } from './switch'
import type { Mode } from './switch'

// "Later" keeps the band away until the chat has grown by this much more.
const SNOOZE_TOKENS = 100_000

// How far this mod's clock may be off from the one Claude Code measures a long answer with.
const CLOCK_SLACK = 1_000

// Kept with the chat, so that a resumed one reads the same; older lines come back.
const MAX_REPLACED_LINES = 50

// How far back to look for the text that ends an answer.
const LAST_ROWS = 10

// The chat's size after the last answer; null while it is not known.
const chatTokens = atom({ plugin: 'receipt', key: 'chatTokens' } as const, null)
const snoozedUntil = atom({ plugin: 'receipt', key: 'snoozedUntil' } as const, 0)
const mode = atom({ plugin: 'receipt', key: 'mode' } as const, 'full')
const replacedLines = atom({ plugin: 'receipt', key: 'replacedLines' } as const, [])
const receipts = { plugin: 'receipt', key: 'receipts' } as const

let isCompacting = false

/** Reads the meters; `agents` keeps every agent as last seen, since a finished one leaves the list. */
async function takeReading($: EngineInterface, agents: Map<string, AgentCost>): Promise<Reading> {
  const [usage, listed] = await Promise.all([$.session.usage(), $.agent.list()])
  for (const { id, type, cost } of listed) {
    agents.set(id, { type, usd: cost?.usd ?? 0 })
  }

  return {
    usd: usage.cost?.usd ?? 0,
    tokens: usage.context.tokens,
    limit: pickLimit(usage.rateLimits),
    agents: new Map(agents),
  }
}

/** The id of the text that ends the last answer, unless it has none or has a receipt already. */
async function findAnswer($: EngineInterface): Promise<string | undefined> {
  const rows = await $.session.messages({ last: LAST_ROWS })
  const id = 'deny' in rows ? undefined : rows.findLast(row => row.role === 'assistant' && row.text !== '')?.uuid
  if (id === undefined || (await $.state.get({ ...receipts, id })).value !== undefined) {
    return undefined
  }

  return id
}

/** Puts a receipt under an answer, and keeps it with the chat while the chat has room for more. */
async function putReceipt($: EngineInterface, id: string, receipt: DrawnReceipt): Promise<void> {
  try {
    await $.state.set({ ...receipts, id }, receipt, { lasts: 'transcript' })
  } catch {
    // A mod may keep 256 values in one chat. Past that a receipt lasts until the session ends.
    await $.state.set({ ...receipts, id }, receipt)
  }
}

/** Compacts the chat and resolves what that cost; a second press meanwhile does nothing. */
async function compact($: EngineInterface): Promise<ModelUsage | undefined> {
  if (isCompacting) {
    return undefined
  }

  isCompacting = true
  try {
    const compacted = await $.session.compact()
    if (compacted.skip === undefined) {
      return compacted.usage
    }

    $.ui.toast(`Not compacted: ${compacted.skip}`)
  } catch (error) {
    $.ui.toast(`Not compacted: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    isCompacting = false
  }

  return undefined
}

/** Switches to the mode asked for, else to the next one, here and in the sessions to come. */
async function switchMode($: EngineInterface, asked?: Mode): Promise<Mode> {
  const chosen = await update($, mode, current => asked ?? modeAfter(current))
  await $.store.set('mode', chosen)

  return chosen
}

export const register: Register = (on, options) => {
  const compactAt = Number(options.compactAt)

  // One bill since the last receipt, one since the question: work that goes on in the background
  // ends with a receipt for all of it. Both are open from the first turn after a start, a clear or
  // a resume, each of which resets or swaps the meters.
  let answerBill: Bill | undefined
  let questionBill: Bill | undefined
  const tallies = () => [answerBill, questionBill].flatMap(bill => (bill === undefined ? [] : [bill.tally]))
  const agents = new Map<string, AgentCost>()
  // What the main chat's cache held after its last request, and when that request ended.
  let cached = 0
  let lastRequestAt: number | undefined
  // What the answer that just ended still waits for, and when the question behind it was asked.
  let pending: string | undefined
  let askedAt: number | undefined

  on('session.start', async ($, e, next) => {
    const stored = parseMode(await $.store.get('mode'))
    if (stored !== undefined) {
      await update($, mode, () => stored)
    }

    await $.command.register({
      name: 'receipt',
      description: 'Switch the line under every answer: full, short or off',
      argumentHint: `[${MODES.join('|')}]`,
      immediate: true,
    })

    return next(e)
  })

  on('command.run', { command: 'receipt' }, async ($, e) => {
    const name = e.args.trim()
    const asked = parseMode(name)
    if (name !== '' && asked === undefined) {
      return { text: `No such mode: ${name}. There are ${MODES.join(', ')}.` }
    }

    return { text: `Receipts: ${await switchMode($, asked)}` }
  })

  // SWITCH_KEY, spelled out: `claude plugin validate` cannot read a constant here, and would warn
  // whoever installs the mod that it may take Enter.
  on('ui.key', { component: 'Prompt', key: 'ctrl+x v' }, async $ => {
    await switchMode($)

    return {}
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) =>
    next({ ...e, props: { ...e.props, text: addSwitch(e.props.text, e.props.columns, await read($, mode)) } }),
  )

  // Raised at a start, a clear, a resume, a fork and a compaction.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source !== 'compact') {
      answerBill = undefined
      questionBill = undefined
      agents.clear()
      askedAt = undefined
    }

    // Only a resume and a fork say how large the chat is and how long ago it was last sent.
    const pause = e.seconds_since_last_response
    cached = e.context_tokens ?? 0
    lastRequestAt = pause === undefined ? undefined : (await $.clock.now()) - pause * 1000
    await update($, chatTokens, () => null)
    await update($, snoozedUntil, () => 0)

    return next(e)
  })

  // Background work may end with no answer to it, when it is stopped say. The next question is
  // then a new one, not a part of the old.
  on('prompt.submit', async ($, e, next) => {
    if (askedAt !== undefined && e.origin.kind !== 'task-notification') {
      const isAnyRunning = (await $.agent.list()).some(agent => agent.status === 'running')
      if (!isAnyRunning) {
        askedAt = undefined
        questionBill = undefined
      }
    }

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      pending = undefined
      if (answerBill === undefined || questionBill === undefined) {
        const now = await takeReading($, agents)
        answerBill ??= openBill(now)
        questionBill ??= openBill(now)
      }
    }

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const startedAt = await $.clock.now()
    const response = yield* next(e)
    const { usage } = response
    if (usage === null) {
      return response
    }

    const { agentId } = e
    if (agentId !== undefined) {
      tallies().forEach(tally => addLoopRequest(tally, agentId, usage, usage.model))

      return response
    }

    let cause: string | undefined
    if (rewrittenTokens(usage, cached) > 0) {
      const { promptCache } = await $.session.usage()
      cause = explainRebuild(promptCache, startedAt - (lastRequestAt ?? startedAt))
    }

    tallies().forEach(tally => addRequest(tally, usage, usage.model, cached, cause))

    cached = usage.cache_read_input_tokens + usage.cache_creation_input_tokens
    lastRequestAt = await $.clock.now()

    return response
  })

  // Not raised for the mod's own call: the button below counts that one itself.
  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    const usage = compacted.skip === undefined ? compacted.usage : undefined
    if (e.agentId === undefined && usage !== undefined) {
      const model = await $.session.model()
      tallies().forEach(tally => addCompaction(tally, usage, model))
    }

    return compacted
  })

  // Raised just before turn.complete, but not for an interrupted answer.
  on('classic.Stop', ($, e, next) => {
    pending = describePending(e.background_tasks ?? [])

    return next(e)
  })

  // Every answer gets its receipt whatever the mode, which only says how much of it is drawn: a
  // switch then changes what is on the screen already.
  on('turn.complete', async ($, e, next) => {
    const now = await takeReading($, agents)
    // An agent's end only refreshes its cost; the receipt comes with the main chat's answer.
    if (e.agentId !== undefined) {
      return next(e)
    }

    // The answer that background work was for: it has the time and the sum since the question.
    const isTotal = askedAt !== undefined && pending === undefined
    const endedAt = await $.clock.now()
    const startedAt = askedAt ?? endedAt - e.durationMs
    const bill = isTotal ? questionBill : answerBill
    const receipt = bill && writeReceipt(bill, now, isTotal)
    if (pending === undefined) {
      questionBill = openBill(now)
      askedAt = undefined
    } else {
      askedAt = startedAt
    }

    await update($, chatTokens, () => now.tokens ?? null)
    const id = await findAnswer($)
    // An answer cut before its first word has no place for one: the next receipt has its cost too.
    if (receipt === undefined || id === undefined) {
      return next(e)
    }

    answerBill = openBill(now)
    const took = endedAt - startedAt
    const time = pending ?? `${formatDuration(took)} · ${e.isAborted ? 'stopped' : 'done'} ${formatClock(endedAt)}`
    const line: ReplacedLine = isTotal
      ? { from: took - CLOCK_SLACK, to: took + CLOCK_SLACK, isWaiting: false }
      : { from: e.durationMs, to: e.durationMs, isWaiting: pending !== undefined }
    // Before `next`, so the closing line is never drawn first and taken away after.
    await update($, replacedLines, lines => [...lines, line].slice(-MAX_REPLACED_LINES), { lasts: 'transcript' })
    await putReceipt($, id, { time, ...receipt })

    return next(e)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const { value: receipt } = await $.state.get({ ...receipts, id: e.requestId })
    const shown = receipt === undefined ? 'off' : await read($, mode)
    if (receipt === undefined || shown === 'off') {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const { time, sum, split } = receipt
    const words = shown === 'full' && split !== undefined ? [time, sum, split] : [time, sum]

    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box marginTop={1}>
          <Text dimColor>∷ receipt: {words.join(' · ')}</Text>
        </Box>
      </Box>
    )
  })

  // "Baked for 5s": one line is enough where a receipt says the same. ctrl+o still shows both.
  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const { durationMs, waitingFor, isExpanded } = e.props
    const isReplaced = (await read($, replacedLines)).some(
      ({ from, to, isWaiting }) => durationMs >= from && durationMs <= to && (isWaiting || waitingFor === undefined),
    )
    if (!isReplaced || isExpanded || (await read($, mode)) === 'off') {
      return next(e)
    }

    const { Box } = $.ui.resolve(e)

    return <Box />
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const tokens = await read($, chatTokens)
    const threshold = Math.max(compactAt, await read($, snoozedUntil))
    const isDue = compactAt > 0 && tokens !== null && tokens >= threshold && (await read($, mode)) !== 'off'
    if (!isDue || e.props.isWorking || e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const compactAndCount = async () => {
      const usage = await compact($)
      if (usage !== undefined) {
        const model = await $.session.model()
        tallies().forEach(tally => addCompaction(tally, usage, model))
      }
    }

    return (
      <Box flexDirection="row" gap={2}>
        <Text dimColor>Every step re-reads {formatTokens(tokens)} tokens</Text>
        <Button key="compact" label="Compact now" onPress={compactAndCount} />
        <Button key="later" label="Later" onPress={() => update($, snoozedUntil, () => tokens + SNOOZE_TOKENS)} />
      </Box>
    )
  })
}
