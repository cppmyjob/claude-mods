'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const {
  compose,
  exhaustion,
  formatCountdown,
  formatTime,
  formatTokens,
  levelTone,
  nextSamples,
  recentRate,
  render,
  renderLeft,
  trackFiveHour,
  visibleWidth,
} = require('./footer-info')

const SCRIPT = path.join(__dirname, 'footer-info.js')

const RESET = '\x1b[0m'

// Epoch seconds of a local wall-clock time, so the tests hold in any time zone.
const at = (day, hour, minute = 0, second = 0) => new Date(2026, 9, day, hour, minute, second).getTime() / 1000

// Thursday 22 October 2026, 11:00 local.
const NOW = at(22, 11)

const session = (overrides = {}) => ({
  model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
  effort: { level: 'max' },
  context_window: {
    total_input_tokens: 160_400,
    context_window_size: 1_000_000,
    used_percentage: 16.04,
    current_usage: { input_tokens: 10, cache_creation_input_tokens: 400, cache_read_input_tokens: 159_990 },
  },
  ...overrides,
})

const limits = (fiveHour, sevenDay) => ({
  rate_limits: {
    five_hour: { used_percentage: fiveHour, resets_at: at(22, 14) },
    seven_day: { used_percentage: sevenDay, resets_at: at(27, 22) },
  },
})

const cache = (overrides = {}) => ({
  prompt_cache: {
    warm: true,
    caching_observed: true,
    ttl: '1h',
    expires_at: NOW + 57 * 60,
    recache_tokens_if_cold: 376_946,
    ...overrides,
  },
})

// The script's environment without the width and margin the calling shell may carry.
const scriptEnv = (extra = {}) => {
  const { COLUMNS, FOOTER_INFO_MARGIN, ...env } = process.env
  return { ...env, NO_COLOR: '1', ...extra }
}

const runScript = (input, extra) =>
  spawnSync(process.execPath, [SCRIPT], { input, env: scriptEnv(extra), encoding: 'utf8' })

test('tokens read as k and M', () => {
  assert.equal(formatTokens(950), '950')
  assert.equal(formatTokens(45_400), '45k')
  assert.equal(formatTokens(200_000), '200k')
  assert.equal(formatTokens(1_000_000), '1M')
  assert.equal(formatTokens(1_250_000), '1.3M')
})

test('times read as local HH:MM, another day with its weekday', () => {
  assert.equal(formatTime(at(22, 13, 50), NOW), '13:50')
  assert.equal(formatTime(at(24, 18), NOW), 'Sat 18:00')
})

test('the countdown reads minutes, then m:ss under ten minutes', () => {
  assert.equal(formatCountdown(57 * 60 + 30), '57m')
  assert.equal(formatCountdown(10 * 60), '10m')
  assert.equal(formatCountdown(9 * 60 + 5), '9:05')
  assert.equal(formatCountdown(-3), '0:00')
})

test('fills are a traffic light', () => {
  assert.equal(levelTone(undefined), 'unknown')
  assert.equal(levelTone(49), 'ok')
  assert.equal(levelTone(50), 'warn')
  assert.equal(levelTone(79), 'warn')
  assert.equal(levelTone(80), 'full')
})

test('the right part names model, effort and context', () => {
  assert.equal(render(session(), { isColored: false }), 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)')
})

test('the window is named only when the percentage counts against it', () => {
  const context = (total_input_tokens, used_percentage) =>
    render(session({ context_window: { ...session().context_window, total_input_tokens, used_percentage } }), { isColored: false })
  // Claude Code 2.1.336 and later counts against the auto-compact window: 400k by default on a 1M model.
  assert.equal(context(300_010, 75), 'claude-opus-5-5 · effort max · ctx 300k (75%)')
  assert.equal(context(20_000, 5), 'claude-opus-5-5 · effort max · ctx 20k (5%)')
  // Set to the whole window, as /autocompact 1m does.
  assert.equal(context(316_000, 32), 'claude-opus-5-5 · effort max · ctx 316k/1M (32%)')
})

test('before the first response, and right after /compact, the context reads as a dash', () => {
  const fresh = session({
    context_window: { total_input_tokens: 0, context_window_size: 200_000, used_percentage: null, current_usage: null },
  })
  assert.equal(render(fresh, { isColored: false }), 'claude-opus-5-5 · effort max · ctx -/200k')
})

test('a model without effort shows no effort part; the model falls back to its display name', () => {
  const { effort, ...withoutEffort } = session()
  assert.equal(render(withoutEffort, { isColored: false }), 'claude-opus-5-5 · ctx 160k/1M (16%)')
  assert.match(render(session({ model: { display_name: 'Opus 5.5' } }), { isColored: false }), /^Opus 5\.5 · /)
})

test('colors: bold orange model, lilac effort, green context under half full', () => {
  const line = render(session())
  assert.ok(line.includes('\x1b[1m\x1b[38;2;215;119;87mclaude-opus-5-5\x1b[0m'))
  assert.ok(line.includes('\x1b[38;2;177;185;249mmax\x1b[0m'))
  assert.ok(line.includes('\x1b[38;2;78;186;101m160k/1M (16%)\x1b[0m'))
  assert.ok(line.includes('\x1b[2m · \x1b[0m'))
})

test('the 5-hour samples keep one window, the last half hour, and restart when the fill drops', () => {
  let state = nextSamples(undefined, 100, 20, NOW)
  assert.deepEqual(state, { resetsAt: 100, samples: [[NOW, 20]] })

  // Unchanged within a minute: no new sample. Changed, or a minute on: a new one.
  assert.equal(nextSamples(state, 100, 20, NOW + 30).samples.length, 1)
  assert.equal(nextSamples(state, 100, 21, NOW + 30).samples.length, 2)
  assert.equal(nextSamples(state, 100, 20, NOW + 60).samples.length, 2)

  // Another window, an old sample, a lower fill: the history starts over.
  assert.deepEqual(nextSamples(state, 200, 20, NOW + 10).samples, [[NOW + 10, 20]])
  assert.deepEqual(nextSamples(state, 100, 25, NOW + 31 * 60).samples, [[NOW + 31 * 60, 25]])
  state = nextSamples(state, 100, 30, NOW + 120)
  assert.deepEqual(nextSamples(state, 100, 10, NOW + 180).samples, [[NOW + 180, 10]])
})

test('the recent pace needs five minutes of samples', () => {
  assert.equal(recentRate([[NOW, 20]], NOW + 4 * 60, 22), undefined)
  assert.equal(recentRate([[NOW, 20]], NOW + 10 * 60, 26), 6 / 600)
  assert.equal(recentRate([[NOW, 20]], NOW + 10 * 60, 20), 0)
})

test('the forecast: recent pace first, the window average without it, nothing past the reset', () => {
  const window = { used_percentage: 40, resets_at: at(22, 14) }

  // 10% per half hour from 40% runs out in three hours: after the 14:00 reset.
  assert.equal(exhaustion('five_hour', window, NOW, 10 / 1800), undefined)
  // 30% per half hour runs out at 12:00, before it.
  assert.equal(exhaustion('five_hour', window, NOW, 30 / 1800), at(22, 12))
  // Idle for the last half hour: no forecast, whatever the average says.
  assert.equal(exhaustion('five_hour', window, NOW, 0), undefined)

  // No recent pace: the window started at 09:00, 40% in two hours runs out at 14:00 — not before.
  assert.equal(exhaustion('five_hour', window, NOW, undefined), undefined)
  const busier = { used_percentage: 50, resets_at: at(22, 14) }
  // 50% in two hours runs out at 13:00.
  assert.equal(exhaustion('five_hour', busier, NOW, undefined), at(22, 13))

  // A week from Tuesday 22:00, 27% after 37 hours runs out about 100 hours on, before the reset.
  const week = { used_percentage: 27, resets_at: at(27, 22) }
  const out = exhaustion('seven_day', week, NOW, undefined)
  assert.ok(out > NOW && out < week.resets_at)

  assert.equal(exhaustion('five_hour', { used_percentage: 100, resets_at: at(22, 14) }, NOW, 1), undefined)
})

test('the left part: limits with their reset, a forecast in front of it, then the cache', () => {
  const calm = renderLeft({ ...limits(21, 10), ...cache() }, { isColored: false, now: NOW, fiveHourRate: 0 })
  assert.equal(calm, '5h 21% (resets 14:00) · 7d 10% · cache 57m')

  const hot = renderLeft({ ...limits(40, 10) }, { isColored: false, now: NOW, fiveHourRate: 30 / 1800 })
  assert.equal(hot, '5h 40% → 100% ~12:00 (resets 14:00) · 7d 10%')

  const week = renderLeft({ ...limits(21, 27) }, { isColored: false, now: NOW, fiveHourRate: 0 })
  assert.match(week, /· 7d 27% → 100% ~\w{3} \d\d:\d\d \(resets Tue 22:00\)$/)

  const spent = renderLeft({ ...limits(100, 10) }, { isColored: false, now: NOW })
  assert.equal(spent, '5h 100% (resets 14:00) · 7d 10%')
})

test('the cache: green countdown, yellow near the end, red and the size when cold', () => {
  assert.equal(renderLeft(cache(), { isColored: false, now: NOW }), 'cache 57m')
  assert.equal(renderLeft(cache({ expires_at: NOW + 245 }), { isColored: false, now: NOW }), 'cache 4:05')
  assert.ok(renderLeft(cache({ expires_at: NOW + 245 }), { now: NOW }).includes('\x1b[38;2;255;193;7m4:05'))
  assert.equal(renderLeft(cache({ warm: false, expires_at: null }), { isColored: false, now: NOW }), 'cache cold (377k)')
  assert.equal(renderLeft(cache({ expires_at: NOW - 1 }), { isColored: false, now: NOW }), 'cache cold (377k)')
  assert.equal(renderLeft(cache({ caching_observed: false }), { isColored: false, now: NOW }), '')
  assert.equal(renderLeft(session(), { isColored: false, now: NOW }), '')
})

test('compose: left at the left, right at the right end, the margin free', () => {
  assert.equal(compose('', 'abc', 10, 4), `${RESET}   abc`)
  assert.equal(compose('', 'abc', 7, 4), 'abc')
  assert.equal(compose('L', 'abc', undefined, 4), 'L  abc')
  assert.equal(compose('LL', 'abc', 12, 4), 'LL   abc')
  assert.equal(visibleWidth(compose('LL', 'abc', 12, 4)), 8)
  assert.equal(compose('LL', 'abc', 8, 4), 'LL  abc')
  assert.equal(compose('LL', '', 12, 4), 'LL')
})

test('the 5-hour history is shared through a file, and a broken file is started over', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'footer-info-'))
  const file = path.join(dir, 'state', 'five-hour.json')
  const data = { rate_limits: { five_hour: { used_percentage: 20, resets_at: at(22, 14) } } }

  assert.equal(trackFiveHour(data, NOW, file), undefined)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).samples, [[NOW, 20]])

  data.rate_limits.five_hour.used_percentage = 26
  assert.equal(trackFiveHour(data, NOW + 600, file), 6 / 600)

  fs.writeFileSync(file, '{broken')
  assert.equal(trackFiveHour(data, NOW + 700, file), undefined)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).samples, [[NOW + 700, 26]])

  assert.equal(trackFiveHour({}, NOW, file), undefined)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the script reads stdin and prints the line; NO_COLOR drops the colors', () => {
  const run = runScript(JSON.stringify(session()))
  assert.equal(run.status, 0)
  assert.equal(run.stdout, 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)')
})

test('with COLUMNS the right part ends the row and the left part starts it', () => {
  const plain = 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)'

  const alone = runScript(JSON.stringify(session()), { COLUMNS: '80' }).stdout
  assert.ok(alone.endsWith(plain))
  assert.equal(visibleWidth(alone), 80 - 4)
  assert.equal(visibleWidth(runScript(JSON.stringify(session()), { COLUMNS: '80', FOOTER_INFO_MARGIN: '0' }).stdout), 80)

  // No five_hour window here, so the run writes no shared history.
  const both = runScript(JSON.stringify({ ...session(), ...cache({ expires_at: Date.now() / 1000 + 3000 }) }), {
    COLUMNS: '120',
  }).stdout
  assert.match(both, /^cache \d+m {2,}/)
  assert.ok(both.endsWith(plain))
  assert.equal(visibleWidth(both), 120 - 4)
})

test('broken input is said on the line, not swallowed', () => {
  const run = runScript('{not json')
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^footer-info: /)
})
