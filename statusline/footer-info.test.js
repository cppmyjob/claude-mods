'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { test } = require('node:test')

const { contextTone, formatTokens, render } = require('./footer-info')

const SCRIPT = path.join(__dirname, 'footer-info.js')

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

test('the script reads stdin and prints the line; NO_COLOR drops the colors', () => {
  const run = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify(session()),
    env: { ...process.env, NO_COLOR: '1' },
    encoding: 'utf8',
  })
  assert.equal(run.status, 0)
  assert.equal(run.stdout, 'claude-opus-5-5 · effort max · ctx 160k/1M (16%)')
})

test('broken input is said on the line, not swallowed', () => {
  const run = spawnSync(process.execPath, [SCRIPT], {
    input: '{not json',
    env: { ...process.env, NO_COLOR: '1' },
    encoding: 'utf8',
  })
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^footer-info: /)
})
