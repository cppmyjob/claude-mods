#!/usr/bin/env node
// Points Claude Code's statusLine at statusline/footer-info.js in this folder.
//
//   node install.js                 set it (backs settings.json up first)
//   node install.js --interval 5    re-run it every 5 s besides the events (default 2)
//   node install.js --force         replace a statusLine that is not this one
//   node install.js --uninstall     remove it, only if it is this one
//
// Settings live in $CLAUDE_CONFIG_DIR/settings.json, or ~/.claude/settings.json.
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const SCRIPT = path.join(__dirname, 'statusline', 'footer-info.js')
const MARK = 'footer-info.js'
const DEFAULT_INTERVAL = 2

const settingsPath = env =>
  path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json')

const parseArgs = argv => {
  const args = { interval: DEFAULT_INTERVAL, isForced: false, isUninstall: false }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--force') {
      args.isForced = true
    } else if (arg === '--uninstall') {
      args.isUninstall = true
    } else if (arg === '--interval') {
      args.interval = Number(argv[(i += 1)])
      if (!Number.isInteger(args.interval) || args.interval < 1) {
        throw new Error('--interval takes a whole number of seconds, 1 or more')
      }
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }

  return args
}

const isOurs = statusLine => typeof statusLine?.command === 'string' && statusLine.command.includes(MARK)

// The settings as they should be, and what changed; throws instead of clobbering.
const plan = (settings, args, script = SCRIPT) => {
  const next = { ...settings }

  if (args.isUninstall) {
    if (!isOurs(settings.statusLine)) {
      return { next: settings, message: 'no footer-info statusLine to remove' }
    }

    delete next.statusLine

    return { next, message: 'removed the footer-info statusLine' }
  }

  if (settings.statusLine !== undefined && !isOurs(settings.statusLine) && !args.isForced) {
    throw new Error(
      `settings already have a statusLine (${JSON.stringify(settings.statusLine.command ?? settings.statusLine)}); ` +
        'run with --force to replace it',
    )
  }

  next.statusLine = {
    type: 'command',
    command: `node "${script.split(path.sep).join('/')}"`,
    refreshInterval: args.interval,
  }

  return { next, message: `statusLine runs ${next.statusLine.command} (refreshInterval ${args.interval} s)` }
}

const main = () => {
  const args = parseArgs(process.argv.slice(2))
  const file = settingsPath(process.env)
  const exists = fs.existsSync(file)
  const text = exists ? fs.readFileSync(file, 'utf8') : '{}'

  let settings
  try {
    settings = JSON.parse(text)
  } catch (error) {
    throw new Error(`${file} is not valid JSON, left untouched: ${error.message}`)
  }

  const { next, message } = plan(settings, args)
  if (JSON.stringify(next) === JSON.stringify(settings)) {
    console.log(`${message}; ${file} is unchanged`)
    return
  }

  if (exists) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = `${file}.bak-footer-info-${stamp}`
    fs.copyFileSync(file, backup)
    console.log(`backup: ${backup}`)
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true })
  }

  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n')
  console.log(`${message}; written to ${file}`)
}

module.exports = { parseArgs, plan, settingsPath }

if (require.main === module) {
  try {
    main()
  } catch (error) {
    console.error(`install: ${error.message}`)
    process.exitCode = 1
  }
}
