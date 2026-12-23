// Named .tsx because `node --test` at the repository root would run a .test.ts file and fail on it.
import type {
  AgentInfo,
  On,
  SessionMessage,
  SessionPromptCache,
  SessionRateLimit,
  WaitingFor,
} from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const OPUS = 'claude-opus-5-6'
const HOUR = 3_600_000

// Opus 5.6, dollars per million tokens: 1-hour write, cache read, output.
const [WRITE, READ, OUTPUT] = [8, 0.2, 20]

/** Stands for Claude Code beneath the mod: its meters, and requests that move them. */
const fakeSession = ($: Engine, on: On) => {
  const clock = mock.clock(on)
  const meters = {
    usd: 0,
    tokens: undefined as number | undefined,
    limits: [] as SessionRateLimit[],
    cache: undefined as SessionPromptCache | undefined,
    agents: [] as AgentInfo[],
  }
  const rows: SessionMessage[] = []
  let next = { read: 0, written: 0, output: 0 }
  let turns = 0

  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 1_000_000, tokens: meters.tokens },
      rateLimits: meters.limits,
      cost: { usd: meters.usd },
      promptCache: meters.cache,
    },
  }))
  on('agent.list', () => ({ value: meters.agents }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    // A Text takes no escape sequences; the engine reads the colors of a status line itself.
    return <Text>{e.component === 'StatusLine' ? (e.props.text ?? '').replace(/\x1b\[[0-9;]*m/g, '') : 'Baked for 1s'}</Text>
  })
  on('session.model', () => ({ value: OPUS }))
  on('session.messages', () => ({ value: rows }))
  on('classic.SessionStart', () => ({}))
  on('classic.Stop', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  // eslint-disable-next-line require-yield
  on('turn.step', async function* (_, e) {
    const { read, written, output } = next
    if (e.agentId === undefined) {
      meters.usd += (read * READ + written * WRITE + output * OUTPUT) / 1_000_000
      meters.tokens = read + written
    }

    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'Done.',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: {
        input_tokens: 0,
        output_tokens: output,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: written,
        ephemeral_5m_input_tokens: 0,
        ephemeral_1h_input_tokens: written,
        model: e.model,
      },
    }
  })

  /** The receipt under an answer, as the screen shows it now. */
  const receiptUnder = async (id: string) => {
    const answer = await $.ui.mount({
      plugin: 'receipt',
      surface: 'terminal',
      component: 'AssistantMessage',
      requestId: id,
      props: { text: 'Done.', isFirstOfReply: true },
    })
    const line = (await answer.find({ type: 'Text', text: /receipt/ }))?.text
    await answer.unmount()

    return line?.replace('∷ receipt: ', '')
  }

  /** Ends a turn whose answer reads `text`, and resolves the receipt under it. */
  const complete = async (turnId: string, text = 'Done.') => {
    rows.push({ role: 'assistant', text, toolUses: [], uuid: turnId })
    await $.turn.complete({ turnId, answer: text, durationMs: 1000, isAborted: false, reason: 'answer' })

    return receiptUnder(turnId)
  }

  /** Ends a turn as Esc does, with what had been written by then. */
  const interrupt = async (turnId: string, text: string) => {
    rows.push({ role: 'assistant', text, toolUses: [], uuid: turnId })
    await $.turn.complete({ turnId, answer: text, durationMs: 4000, isAborted: true, reason: 'aborted' })

    return receiptUnder(turnId)
  }

  /** An answer that costs five cents and ends with this many agents still at work, in full. */
  const answerWaitingFor = async (agents: number) => {
    const turnId = `turn-${(turns += 1)}`
    await $.turn.start({ text: 'Go on', turnId })
    meters.usd += 0.05
    await $.classic.Stop({
      stop_hook_active: false,
      background_tasks: Array.from({ length: agents }, (_, i) => ({
        id: `a${i}`,
        type: 'subagent',
        status: 'running',
        description: 'Look around',
      })),
    })

    return complete(turnId)
  }

  /** Whether the screen shows Claude Code's own closing line, as it would draw it now. */
  const showsClosingLine = async (props: { durationMs: number; isExpanded?: boolean; waitingFor?: WaitingFor }) => {
    const line = await $.ui.mount({
      plugin: 'receipt',
      surface: 'terminal',
      component: 'TurnDuration',
      props: { word: 'Baked', ...props },
    })
    const isShown = (await line.find({ type: 'Text', text: /Baked/ })) !== undefined
    await line.unmount()

    return isShown
  }

  return {
    clock,
    meters,
    complete,
    interrupt,
    receiptUnder,
    answerWaitingFor,
    showsClosingLine,
    /** One answer of the main chat, from its prompt to the line under it. */
    answer: async (read: number, written: number, output: number) => {
      const turnId = `turn-${(turns += 1)}`
      next = { read, written, output }
      await $.turn.start({ text: 'Go on', turnId })
      for await (const _ of $.turn.step({ turnId, index: 0, model: OPUS, messageCount: 1 })) {
        // The response is read to its end, as the screen reads it.
      }

      // How long it took and when it ended have a test of their own.
      return (await complete(turnId))?.replace(/^1s · done [^·]+ · /, '')
    },
  }
}

const agent = (id: string, type: string, usd: number): AgentInfo => ({
  id,
  type,
  description: type,
  label: type,
  status: 'completed',
  taskStatus: 'completed',
  kind: 'local_agent',
  startTime: 0,
  cwd: '/',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: false,
  cost: { usd },
})

describe('the line under an answer', () => {
  test('comes with every answer, and with its own cost alone', async ($, on) => {
    const session = fakeSession($, on)

    expect(await session.answer(0, 50_000, 5_000)).toBe('≈$0.50 · new text 80%, answer 20%')
    expect(await session.answer(50_000, 0, 1_000)).toBe('≈$0.03')
  })

  test('stands in for the closing line, whose words it has', async ($, on) => {
    const session = fakeSession($, on)
    expect(await session.showsClosingLine({ durationMs: 1000 })).toBe(true)

    expect(await session.answerWaitingFor(0)).toMatch(/^1s · done \d{1,2}:\d{2}( [AP]M)? · ≈\$0\.05$/)
    expect(await session.showsClosingLine({ durationMs: 1000 })).toBe(false)
    // ctrl+o shows everything.
    expect(await session.showsClosingLine({ durationMs: 1000, isExpanded: true })).toBe(true)
    // Claude Code waits for something this receipt does not name.
    expect(await session.showsClosingLine({ durationMs: 1000, waitingFor: { agents: [], workflows: 1 } })).toBe(true)
    // An answer from before the mod was there has no receipt, so its line stays.
    expect(await session.showsClosingLine({ durationMs: 2000 })).toBe(true)
  })

  test('says what is still at work, then counts from the question to the end of it all', async ($, on) => {
    const session = fakeSession($, on)
    expect(await session.answerWaitingFor(2)).toBe('waiting for 2 background agents · ≈$0.05')
    const waitingFor = { agents: [], workflows: 0 }
    expect(await session.showsClosingLine({ durationMs: 1000, waitingFor })).toBe(false)

    await session.clock.advance(30_000)
    expect(await session.answerWaitingFor(1)).toBe('waiting for 1 background agent · ≈$0.05')
    await session.clock.advance(60_000)
    // Three answers of five cents: the last has the sum for all of them.
    expect(await session.answerWaitingFor(0)).toMatch(/^1m 31s · done .* · ≈\$0\.15 in all$/)
    // Claude Code's own count of the same time is a few milliseconds off.
    expect(await session.showsClosingLine({ durationMs: 91_012 })).toBe(false)
    expect(await session.showsClosingLine({ durationMs: 95_000 })).toBe(true)

    expect(await session.answerWaitingFor(0)).toMatch(/^1s · done .* · ≈\$0\.05$/)
  })

  test('a question asked after the agents were stopped is not a part of the old one', async ($, on) => {
    const session = fakeSession($, on)
    await session.answerWaitingFor(1)
    await session.clock.advance(HOUR)
    session.meters.agents = [{ ...agent('a0', 'Explore', 0), status: 'killed' }]
    await $.prompt.submit({ text: 'And now?', wait: false, origin: { kind: 'composer' } })

    expect(await session.answerWaitingFor(1)).toBe('waiting for 1 background agent · ≈$0.05')
    expect(await session.answerWaitingFor(0)).toMatch(/^1s · done .* · ≈\$0\.10 in all$/)
  })

  test('an interrupted answer was stopped, not done', async ($, on) => {
    const session = fakeSession($, on)
    await $.turn.start({ text: 'Go on', turnId: 'cut' })
    session.meters.usd += 0.05

    expect(await session.interrupt('cut', 'Once upon a')).toMatch(/^4s · stopped .* · ≈\$0\.05$/)
  })

  test('one cut before its first word leaves its cost to the next receipt', async ($, on) => {
    const session = fakeSession($, on)
    await session.answerWaitingFor(0)
    await $.turn.start({ text: 'Go on', turnId: 'cut' })
    session.meters.usd += 0.05

    expect(await session.interrupt('cut', '')).toBeUndefined()
    // The answer before it keeps its own.
    expect(await session.receiptUnder('turn-1')).toMatch(/≈\$0\.05$/)
    expect(await session.answerWaitingFor(0)).toMatch(/≈\$0\.10$/)
  })

  test('is still drawn where the chat keeps no more of them', async ($, on) => {
    const session = fakeSession($, on)
    on('state.set', (_, e, next) => (e.key === 'receipts' && e.lasts !== undefined ? { deny: 'no room' } : next(e)))

    expect(await session.answerWaitingFor(0)).toMatch(/≈\$0\.05$/)
  })

  test('an agent that finishes writes none; the next answer has its cost', async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 50_000, 5_000)

    session.meters.usd += 4
    session.meters.agents = [agent('a1', 'Explore', 4)]
    await $.turn.complete({
      turnId: 'agent-turn',
      agentId: 'a1',
      answer: 'Found it.',
      durationMs: 1000,
      isAborted: false,
      reason: 'answer',
    })
    expect(await session.receiptUnder('agent-turn')).toBeUndefined()

    // Claude Code has dropped the agent from its list by the time of the answer.
    session.meters.agents = []
    expect(await session.answer(50_000, 0, 10_000)).toBe('≈$4.21 · agents 95%: Explore · rest 5%')
  })

  test('a resumed chat says what the pause cost', async ($, on) => {
    const session = fakeSession($, on)
    session.meters.usd = 12
    await $.classic.SessionStart({ source: 'resume', context_tokens: 300_000, seconds_since_last_response: 57_600 })

    expect(await session.answer(0, 300_000, 5_000)).toBe(
      '≈$2.50 · cache rebuild 96%: the chat sat idle for 16h · rest 4%',
    )
  })

  test('a pause inside a session does too', async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 300_000, 5_000)
    await session.clock.advance(3 * HOUR)

    expect(await session.answer(0, 301_000, 5_000)).toBe(
      '≈$2.51 · cache rebuild 96%: the chat sat idle for 3h · rest 4%',
    )
  })

  test('a cache lost with no pause names what Claude Code found', async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 300_000, 5_000)

    session.meters.cache = { isWarm: true, ttl: '1h', lastMissCauses: ['likely_server_side'] }
    expect(await session.answer(0, 300_000, 5_000)).toBe(
      '≈$2.50 · cache rebuild 96%: nothing changed here, the server likely dropped it · rest 4%',
    )
  })

  test('after a compaction the shorter chat is new text, not a rebuild', async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 300_000, 5_000)
    await $.classic.SessionStart({ source: 'compact' })

    expect(await session.answer(0, 40_000, 4_000)).toBe('≈$0.40 · new text 80%, answer 20%')
  })

  test('a cleared chat starts from its own meters', async ($, on) => {
    const session = fakeSession($, on)
    session.meters.agents = [agent('a1', 'Explore', 4)]
    await session.answer(0, 50_000, 5_000)
    await $.classic.SessionStart({ source: 'clear' })
    session.meters.usd = 0
    session.meters.agents = []

    expect(await session.answer(0, 50_000, 5_000)).toBe('≈$0.50 · new text 80%, answer 20%')
  })

  test('the weekly limit shows for an account that has only that one', async ($, on) => {
    const session = fakeSession($, on)
    session.meters.limits = [{ kind: 'seven_day', percentUsed: 8, resetsAt: '2026-12-30T01:00:00.000Z' }]
    await $.turn.start({ text: 'Go on', turnId: 'first' })
    session.meters.limits = [{ kind: 'seven_day', percentUsed: 8.4, resetsAt: '2026-12-30T01:00:00.000Z' }]

    expect(await session.answer(0, 5_000, 500)).toBe('≈$0.05 · 7d +0.4%')
  })
})

describe('the switch', () => {
  const statusLine = async ($: Engine) => {
    const row = await $.ui.mount({
      plugin: 'receipt',
      surface: 'terminal',
      component: 'StatusLine',
      props: { text: 'main', isManaged: false, isWorking: false, maxRows: 5, columns: 100 },
    })
    const text = (await row.find({ type: 'Text' }))?.text
    await row.unmount()

    return text
  }
  // The kit presses no key at the prompt; the chord does what the bare command does.
  const run = async ($: Engine, args = '') =>
    (
      await $.command.run({
        command: 'receipt',
        args,
        origin: { kind: 'composer' },
        presentation: { isFullscreen: true, columns: 100 },
      })
    ).text

  test('goes round full, short and off, and says where it stands', async ($, on) => {
    const session = fakeSession($, on)
    mock.store(on)
    await session.answer(0, 5_000, 500)
    expect(await statusLine($)).toBe('main · receipt full (ctrl+x v)')
    expect(await session.answer(5_000, 50_000, 5_000)).toBe('≈$0.50 · new text 80%, answer 20%')

    await run($)
    expect(await statusLine($)).toBe('main · receipt short (ctrl+x v)')
    expect(await session.answer(55_000, 50_000, 5_000)).toBe('≈$0.51')

    await run($)
    expect(await statusLine($)).toBe('main · receipt off (ctrl+x v)')
    expect(await session.answer(105_000, 400_000, 5_000)).toBeUndefined()
    // Off is off: no offer to compact either, though the chat is large.
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await band.find({ key: 'compact' })).toBeUndefined()
    await band.unmount()

    await run($)
    expect(await session.answer(505_000, 0, 5_000)).toBe('≈$0.20 · history 50%, answer 50%')
  })

  test('leaves Claude Code its closing line when off', async ($, on) => {
    const session = fakeSession($, on)
    mock.store(on, { mode: 'off' })
    on('command.register', () => ({ value: { command: 'receipt' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    // The mode was chosen in an earlier session.
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

    expect(await session.answerWaitingFor(0)).toBeUndefined()
    expect(await session.showsClosingLine({ durationMs: 1000 })).toBe(true)
  })

  test('changes every receipt on the screen at once, not only those to come', async ($, on) => {
    const session = fakeSession($, on)
    mock.store(on)
    await session.answer(0, 50_000, 5_000)
    await session.answer(50_000, 50_000, 5_000)
    const onScreen = async () =>
      Promise.all(['turn-1', 'turn-2'].map(async id => (await session.receiptUnder(id))?.replace(/^1s · done [^·]+ · /, '')))
    const full = ['≈$0.50 · new text 80%, answer 20%', '≈$0.51 · new text 78%, answer 20%, rest 2%']
    expect(await onScreen()).toEqual(full)

    await run($, 'off')
    expect(await onScreen()).toEqual([undefined, undefined])
    expect(await session.showsClosingLine({ durationMs: 1000 })).toBe(true)

    // An answer given meanwhile has one too, once they are back.
    expect(await session.answer(100_000, 0, 5_000)).toBeUndefined()
    await run($, 'short')
    expect(await onScreen()).toEqual(['≈$0.50', '≈$0.51'])
    expect(await session.receiptUnder('turn-3')).toMatch(/≈\$0\.12$/)

    await run($, 'full')
    expect(await onScreen()).toEqual(full)
    expect(await session.showsClosingLine({ durationMs: 1000 })).toBe(false)
  })

  test('is a command too: /receipt, with a mode or without', async ($, on) => {
    const session = fakeSession($, on)
    mock.store(on)

    expect(await run($, 'off')).toBe('Receipts: off')
    expect(await run($)).toBe('Receipts: full')
    expect(await run($, 'loud')).toBe('No such mode: loud. There are full, short, off.')
    expect(await session.answerWaitingFor(0)).toMatch(/≈\$0\.05$/)
  })
})

const BAND = {
  plugin: 'receipt',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

describe('the band above the prompt', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`offers to compact a large chat, on ${surface}`, async ($, on) => {
      const session = fakeSession($, on)
      let compactions = 0
      on('session.compact', () => {
        compactions += 1

        return { messages: [{ role: 'assistant', text: 'What was done so far.', toolUses: [] }] }
      })

      await session.answer(0, 200_000, 100)
      const small = await $.ui.mount({ ...BAND, surface })
      expect(await small.find({ key: 'compact' })).toBeUndefined()
      await small.unmount()

      await session.answer(200_000, 600_000, 100)
      const band = await $.ui.mount({ ...BAND, surface })
      expect((await band.find({ type: 'Text', text: /re-reads/ }))?.text).toBe('Every step re-reads 800k tokens')
      await band.press({ key: 'compact' })
      expect(compactions).toBe(1)
      await band.unmount()

      const busy = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, isWorking: true } })
      expect(await busy.find({ key: 'compact' })).toBeUndefined()
      await busy.unmount()
    })
  }

  test('a compaction from the button is in the next receipt', async ($, on) => {
    const session = fakeSession($, on)
    on('session.compact', () => {
      session.meters.usd += (800_000 * READ + 5_000 * OUTPUT) / 1_000_000

      return {
        messages: [{ role: 'assistant', text: 'What was done so far.', toolUses: [] }],
        usage: {
          input_tokens: 0,
          output_tokens: 5_000,
          cache_read_input_tokens: 800_000,
          cache_creation_input_tokens: 0,
        },
      }
    })
    await session.answer(0, 800_000, 100)
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await band.press({ key: 'compact' })
    await $.classic.SessionStart({ source: 'compact' })

    expect(await session.answer(0, 40_000, 4_000)).toBe('≈$0.66 · new text 48%, compaction 39%, answer 12%')
    await band.unmount()
  })

  test('"Later" keeps it away until the chat grew by another 100k', async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 320_000, 100)
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await band.press({ key: 'later' })
    expect(await band.find({ key: 'compact' })).toBeUndefined()

    await session.answer(320_000, 90_000, 100)
    expect(await band.find({ key: 'compact' })).toBeUndefined()

    await session.answer(410_000, 20_000, 100)
    expect(await band.find({ key: 'compact' })).toBeDefined()
    await band.unmount()
  })

  test('"Later" is about this chat: a compaction or a clear forgets it', async ($, on) => {
    const session = fakeSession($, on)
    for (const source of ['compact', 'clear'] as const) {
      await session.answer(0, 320_000, 100)
      const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
      await band.press({ key: 'later' })
      await $.classic.SessionStart({ source })
      expect(await band.find({ key: 'compact' })).toBeUndefined()

      await session.answer(0, 310_000, 100)
      expect(await band.find({ key: 'compact' })).toBeDefined()
      await band.unmount()
    }
  })

  test('says why a compaction did not happen', async ($, on) => {
    const session = fakeSession($, on)
    const toasts: string[] = []
    on('ui.toast', (_, e) => {
      toasts.push(e.text ?? '')

      return { value: undefined }
    })
    on('session.compact', () => ({ skip: 'a hook said no' }))
    await session.answer(0, 320_000, 100)
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await band.press({ key: 'compact' })

    expect(toasts).toEqual(['Not compacted: a hook said no'])
    await band.unmount()
  })

  test('never shows with the option at 0', { options: { compactAt: 0 } }, async ($, on) => {
    const session = fakeSession($, on)
    await session.answer(0, 900_000, 100)
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await band.find({ key: 'compact' })).toBeUndefined()
    await band.unmount()
  })
})
