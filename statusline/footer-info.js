#!/usr/bin/env node
// Claude Code status line. Left: subscription limits with a forecast, and the prompt cache's
// countdown. Right: the model, its reasoning effort and the context window's fill.
// Reads the session JSON Claude Code writes to stdin and prints one colored line.
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const RESET = '\x1b[0m'
const BOLD = '\x1b[1m'
const DIM = '\x1b[2m'

const rgb = (r, g, b) => `\x1b[38;2;${r};${g};${b}m`

// Claude Code's dark theme: claude, permission, success, warning, error, inactive.
const COLORS = {
  model: rgb(215, 119, 87),
  effort: rgb(177, 185, 249),
  ok: rgb(78, 186, 101),
  warn: rgb(255, 193, 7),
  full: rgb(255, 107, 128),
  unknown: rgb(153, 153, 153),
}

const SEPARATOR = ' · '

// Cells the status line row keeps beside the text; FOOTER_INFO_MARGIN overrides it.
const DEFAULT_MARGIN = 4

// Gap kept between the left and the right part when both are drawn.
const MIN_GAP = 2

const FIVE_HOURS = 5 * 3600
const SEVEN_DAYS = 7 * 24 * 3600

// The 5-hour forecast follows the pace of the last half hour once it spans five minutes.
const RECENT_LOOKBACK = 30 * 60
const RECENT_MIN_SPAN = 5 * 60
const SAMPLE_EVERY = 60

// Average pace is trusted only after this much of the window has passed.
const MIN_ELAPSED = { five_hour: 10 * 60, seven_day: 3600 }

// The cache countdown turns yellow this close to going cold.
const CACHE_WARN = 5 * 60

const STATE_FILE = path.join(os.tmpdir(), 'claude-footer-info', 'five-hour.json')

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const ANSI = /\x1b\[[0-9;]*m/g

const visibleWidth = text => [...text.replace(ANSI, '')].length

const formatTokens = n => {
  if (n >= 1_000_000) {
    return `${Math.round(n / 100_000) / 10}M`
  }

  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}k`
  }

  return String(n)
}

const pad2 = n => String(n).padStart(2, '0')

// Local wall-clock time; another day than `now` gets its weekday in front.
const formatTime = (epochSeconds, nowSeconds) => {
  const at = new Date(epochSeconds * 1000)
  const now = new Date(nowSeconds * 1000)
  const clock = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`

  return at.toDateString() === now.toDateString() ? clock : `${WEEKDAYS[at.getDay()]} ${clock}`
}

// 59m while ten minutes or more remain, then m:ss.
const formatCountdown = seconds => {
  const s = Math.max(0, Math.floor(seconds))

  return s >= 600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 60)}:${pad2(s % 60)}`
}

// Traffic light on a fill: green under half, yellow under 80%, red from 80%.
const levelTone = percent => {
  if (percent === undefined) {
    return 'unknown'
  }

  if (percent >= 80) {
    return 'full'
  }

  return percent >= 50 ? 'warn' : 'ok'
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value)

// The 5-hour samples as they should be after this run: one window's, the last half hour of it.
const nextSamples = (state, resetsAt, percent, now) => {
  let samples = state && state.resetsAt === resetsAt && Array.isArray(state.samples) ? state.samples : []
  samples = samples.filter(([t]) => isNumber(t) && now - t <= RECENT_LOOKBACK)

  // A fill that went down means usage aged out: the earlier pace no longer holds.
  if (samples.some(([, p]) => p > percent)) {
    samples = []
  }

  const last = samples[samples.length - 1]
  if (!last || last[1] !== percent || now - last[0] >= SAMPLE_EVERY) {
    samples = [...samples, [now, percent]]
  }

  return { resetsAt, samples }
}

// Percent per second over the samples, once they span long enough; else undefined.
const recentRate = (samples, now, percent) => {
  const first = samples[0]
  if (!first || now - first[0] < RECENT_MIN_SPAN) {
    return undefined
  }

  return Math.max(0, (percent - first[1]) / (now - first[0]))
}

// When the window's fill reaches 100% at its pace, if that comes before its reset.
const exhaustion = (kind, window, now, rate) => {
  const percent = window.used_percentage
  if (percent >= 100) {
    return undefined
  }

  let pace = rate
  if (pace === undefined) {
    const length = kind === 'five_hour' ? FIVE_HOURS : SEVEN_DAYS
    const elapsed = now - (window.resets_at - length)
    pace = elapsed >= MIN_ELAPSED[kind] && percent > 0 ? percent / elapsed : undefined
  }

  if (!pace) {
    return undefined
  }

  const at = now + (100 - percent) / pace

  return at < window.resets_at ? at : undefined
}

// Each part is a list of runs: { text, color?, bold?, dim? }.
const limitPart = (kind, window, now, rate) => {
  const percent = Math.round(window.used_percentage)
  const runs = [
    { text: kind === 'five_hour' ? '5h ' : '7d ', dim: true },
    { text: `${percent}%`, color: levelTone(percent) },
  ]

  const out = exhaustion(kind, window, now, rate)
  if (out !== undefined) {
    runs.push({ text: ` → 100% ~${formatTime(out, now)}`, color: 'full', bold: true })
  }

  // The weekly reset is days away; it is shown only beside a forecast or a spent limit.
  if (kind === 'five_hour' || out !== undefined || percent >= 100) {
    runs.push({ text: ` (resets ${formatTime(window.resets_at, now)})`, dim: true })
  }

  return runs
}

const cachePart = (cache, now) => {
  if (!cache || !cache.caching_observed) {
    return undefined
  }

  const left = isNumber(cache.expires_at) ? cache.expires_at - now : 0
  if (cache.warm && left > 0) {
    return [
      { text: 'cache ', dim: true },
      { text: formatCountdown(left), color: left <= CACHE_WARN ? 'warn' : 'ok' },
    ]
  }

  // Cold: the next request writes the whole prefix to the cache again.
  const recache = isNumber(cache.recache_tokens_if_cold) ? ` (${formatTokens(cache.recache_tokens_if_cold)})` : ''

  return [{ text: 'cache ', dim: true }, { text: `cold${recache}`, color: 'full', bold: true }]
}

const leftParts = (data, { now, fiveHourRate } = {}) => {
  const result = []
  const limits = data.rate_limits ?? {}

  for (const kind of ['five_hour', 'seven_day']) {
    const window = limits[kind]
    if (window && isNumber(window.used_percentage) && isNumber(window.resets_at)) {
      result.push(limitPart(kind, window, now, kind === 'five_hour' ? fiveHourRate : undefined))
    }
  }

  const cache = cachePart(data.prompt_cache, now)
  if (cache) {
    result.push(cache)
  }

  return result
}

const rightParts = data => {
  const result = []

  const model = data.model?.id ?? data.model?.display_name
  if (model) {
    result.push([{ text: model, color: 'model', bold: true }])
  }

  // Absent for a model without the effort parameter; live, `max` included.
  const effort = data.effort?.level
  if (effort !== undefined && effort !== null) {
    result.push([{ text: 'effort ', dim: true }, { text: String(effort), color: 'effort' }])
  }

  const ctx = data.context_window
  if (ctx && ctx.context_window_size > 0) {
    // current_usage is null before the first response and right after /compact.
    const isFresh = ctx.current_usage === null || ctx.current_usage === undefined
    const used = isFresh ? '-' : formatTokens(ctx.total_input_tokens ?? 0)
    const percent = isFresh || !isNumber(ctx.used_percentage) ? undefined : Math.round(ctx.used_percentage)
    const suffix = percent === undefined ? '' : ` (${percent}%)`

    // Since Claude Code 2.1.336 the percentage counts against the auto-compact window, 400k by default
    // on a 1M model. Beside "/1M" it would look like a wrong sum, so the window is left out then.
    const ofWindow = ((ctx.total_input_tokens ?? 0) * 100) / ctx.context_window_size
    const isOfWindow = percent === undefined || Math.abs(percent - ofWindow) <= 1
    const size = isOfWindow ? `/${formatTokens(ctx.context_window_size)}` : ''

    result.push([
      { text: 'ctx ', dim: true },
      { text: `${used}${size}${suffix}`, color: levelTone(percent) },
    ])
  }

  return result
}

const paint = (run, isColored) => {
  if (!isColored) {
    return run.text
  }

  const style = (run.bold ? BOLD : '') + (run.dim ? DIM : '') + (run.color ? COLORS[run.color] : '')

  return style === '' ? run.text : `${style}${run.text}${RESET}`
}

const join = (parts, isColored) =>
  parts
    .map(runs => runs.map(run => paint(run, isColored)).join(''))
    .join(paint({ text: SEPARATOR, dim: true }, isColored))

// The right part alone: model, effort, context.
const render = (data, { isColored = true } = {}) => join(rightParts(data), isColored)

const renderLeft = (data, { isColored = true, now, fiveHourRate } = {}) =>
  join(leftParts(data, { now, fiveHourRate }), isColored)

// Left part at the left, right part pushed to the right end of `columns` cells, `margin` of them
// left free. Without a width, or when both do not fit, the parts are joined by the minimum gap.
// The reset in front of leading spaces keeps them from being trimmed as whitespace.
const compose = (left, right, columns, margin) => {
  if (left === '') {
    const room = columns === undefined ? 0 : columns - margin - visibleWidth(right)

    return room > 0 ? `${RESET}${' '.repeat(room)}${right}` : right
  }

  if (right === '') {
    return left
  }

  const gap = columns === undefined ? MIN_GAP : columns - margin - visibleWidth(left) - visibleWidth(right)

  return `${left}${' '.repeat(Math.max(MIN_GAP, gap))}${right}`
}

const readInt = value => {
  const n = Number.parseInt(value ?? '', 10)

  return Number.isNaN(n) || n < 0 ? undefined : n
}

const readState = file => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

// Written whole under another name and moved over, so a parallel session never reads half a file.
// A lost write only costs one sample.
const writeState = (file, state) => {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, JSON.stringify(state))
    fs.renameSync(temp, file)
  } catch {
    // The forecast falls back to the window's average pace.
  }
}

// Records this run's 5-hour fill and returns the recent pace, shared by every session on the machine.
const trackFiveHour = (data, now, file = STATE_FILE) => {
  const window = data.rate_limits?.five_hour
  if (!window || !isNumber(window.used_percentage) || !isNumber(window.resets_at)) {
    return undefined
  }

  const before = readState(file)
  const after = nextSamples(before, window.resets_at, window.used_percentage, now)
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    writeState(file, after)
  }

  return recentRate(after.samples, now, window.used_percentage)
}

module.exports = {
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
}

if (require.main === module) {
  let raw = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => (raw += chunk))
  process.stdin.on('end', () => {
    const isColored = !process.env.NO_COLOR
    let left = ''
    let right
    try {
      const data = JSON.parse(raw)
      const now = Date.now() / 1000
      left = renderLeft(data, { isColored, now, fiveHourRate: trackFiveHour(data, now) })
      right = render(data, { isColored })
    } catch (error) {
      // A broken line says so rather than going blank.
      right = paint({ text: `footer-info: ${error.message}`, color: 'full' }, isColored)
    }

    // Claude Code sets COLUMNS to the terminal's width.
    const columns = readInt(process.env.COLUMNS)
    const margin = readInt(process.env.FOOTER_INFO_MARGIN) ?? DEFAULT_MARGIN
    process.stdout.write(compose(left, right, columns, margin))
  })
}
