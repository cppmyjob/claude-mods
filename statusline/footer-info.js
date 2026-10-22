#!/usr/bin/env node
// Claude Code status line: the model, its reasoning effort and the context window's fill.
// Reads the session JSON Claude Code writes to stdin and prints one colored line.
'use strict'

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

const formatTokens = n => {
  if (n >= 1_000_000) {
    return `${Math.round(n / 100_000) / 10}M`
  }

  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}k`
  }

  return String(n)
}

// Traffic light on the window's fill: the closer to full, the sooner a compaction.
const contextTone = percent => {
  if (percent === undefined) {
    return 'unknown'
  }

  if (percent >= 80) {
    return 'full'
  }

  return percent >= 50 ? 'warn' : 'ok'
}

// Each part is a list of runs: { text, color?, bold?, dim? }.
const parts = data => {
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
    const percent =
      isFresh || ctx.used_percentage === null || ctx.used_percentage === undefined
        ? undefined
        : Math.round(ctx.used_percentage)
    const suffix = percent === undefined ? '' : ` (${percent}%)`

    result.push([
      { text: 'ctx ', dim: true },
      { text: `${used}/${formatTokens(ctx.context_window_size)}${suffix}`, color: contextTone(percent) },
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

const render = (data, { isColored = true } = {}) =>
  parts(data)
    .map(runs => runs.map(run => paint(run, isColored)).join(''))
    .join(paint({ text: SEPARATOR, dim: true }, isColored))

module.exports = { contextTone, formatTokens, render }

if (require.main === module) {
  let raw = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => (raw += chunk))
  process.stdin.on('end', () => {
    const isColored = !process.env.NO_COLOR
    try {
      process.stdout.write(render(JSON.parse(raw), { isColored }))
    } catch (error) {
      // A broken line says so rather than going blank.
      process.stdout.write(paint({ text: `footer-info: ${error.message}`, color: 'full' }, isColored))
    }
  })
}
