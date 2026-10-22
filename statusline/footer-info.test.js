'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { test } = require('node:test')

const { alignRight, contextTone, formatTokens, render, visibleWidth } = require('./footer-info')

const SCRIPT = path.join(__dirname, 'footer-info.js')

const RESET = '\x1b[0m'

// The script's environment without the width and margin the calling shell may carry.
const scriptEnv = (extra = {}) => {
  const { COLUMNS, FOOTER_INFO_MARGIN, ...env } = process.env
  return { ...env, NO_COLOR: '1', ...extra }
}

const runScript = (input, extra) =>
  spawnSync(process.execPath, [SCRIPT], { input, env: scriptEnv(extra), encoding: 'utf8' })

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

test('tokens read as k and M', () => {
  assert.equal(formatTokens(950), '950')
  assert.equal(formatTokens(45_400), '45k')
  assert.equal(formatTokens(200_000), '200k')
  assert.equal(formatTokens(1_000_000), '1M')
  assert.equal(formatTokens(1_250_000), '1.3M')
})

test('the context color is a traffic light on the fill', () => {
  assert.equal(contextTone(undefined), 'unknown')
  assert.equal(contextTone(49), 'ok')
  assert.equal(contextTone(50), 'warn')
  assert.equal(contextTone(79), 'warn')
  assert.equal(contextTone(80), 'full')
})

test('the line names model, effort and context', () => {
  assert.equal(render(session(), { isColored: false }), 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)')
})

test('before the first response, and right after /compact, the context reads as a dash', () => {
  const fresh = session({
    context_window: { total_input_tokens: 0, context_window_size: 200_000, used_percentage: null, current_usage: null },
  })
  assert.equal(render(fresh, { isColored: false }), 'claude-opus-5-5 · effort max · ctx -/200k')
})

test('a model without effort shows no effort part', () => {
  const { effort, ...withoutEffort } = session()
  assert.equal(render(withoutEffort, { isColored: false }), 'claude-opus-5-5 · ctx 160k/1M (16%)')
})

test('the model falls back to its display name', () => {
  const line = render(session({ model: { display_name: 'Opus 5.5' } }), { isColored: false })
  assert.match(line, /^Opus 5\.5 · /)
})

test('colors: bold orange model, lilac effort, green context under half full', () => {
  const line = render(session())
  assert.ok(line.includes('\x1b[1m\x1b[38;2;215;119;87mclaude-opus-5-5\x1b[0m'))
  assert.ok(line.includes('\x1b[38;2;177;185;249mmax\x1b[0m'))
  assert.ok(line.includes('\x1b[38;2;78;186;101m160k/1M (16%)\x1b[0m'))
  assert.ok(line.includes('\x1b[2m · \x1b[0m'))
})

test('the visible width ignores color codes', () => {
  assert.equal(visibleWidth(render(session())), render(session(), { isColored: false }).length)
})

test('right alignment leaves the margin free and keeps a line that does not fit left', () => {
  const line = 'abc'
  assert.equal(alignRight(line, 10, 4), `${RESET}   abc`)
  assert.equal(visibleWidth(alignRight(line, 10, 4)), 6)
  assert.equal(alignRight(line, 7, 4), line)
  assert.equal(alignRight(line, 5, 4), line)
})

test('the script reads stdin and prints the line; NO_COLOR drops the colors', () => {
  const run = runScript(JSON.stringify(session()))
  assert.equal(run.status, 0)
  assert.equal(run.stdout, 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)')
})

test('with COLUMNS the script right-aligns, FOOTER_INFO_MARGIN sets the room left free', () => {
  const plain = 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)'

  const aligned = runScript(JSON.stringify(session()), { COLUMNS: '80' }).stdout
  assert.ok(aligned.endsWith(plain))
  assert.equal(visibleWidth(aligned), 80 - 4)

  const flush = runScript(JSON.stringify(session()), { COLUMNS: '80', FOOTER_INFO_MARGIN: '0' }).stdout
  assert.equal(visibleWidth(flush), 80)

  const narrow = runScript(JSON.stringify(session()), { COLUMNS: '40' }).stdout
  assert.equal(narrow, plain)
})

test('broken input is said on the line, not swallowed', () => {
  const run = runScript('{not json')
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^footer-info: /)
})
