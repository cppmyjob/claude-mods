'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const { parseArgs, plan } = require('./install')

const INSTALL = path.join(__dirname, 'install.js')
const SCRIPT = path.join('/opt', 'mods', 'statusline', 'footer-info.js')

const install = (configDir, ...argv) =>
  spawnSync(process.execPath, [INSTALL, ...argv], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
    encoding: 'utf8',
  })

test('arguments: interval, force, uninstall', () => {
  assert.deepEqual(parseArgs([]), { interval: 2, isForced: false, isUninstall: false })
  assert.equal(parseArgs(['--interval', '5']).interval, 5)
  assert.throws(() => parseArgs(['--interval', '0']), /whole number/)
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/)
})

test('install keeps every other setting and points at the script', () => {
  const { next } = plan({ model: 'opus', theme: 'dark' }, parseArgs([]), SCRIPT)
  assert.equal(next.model, 'opus')
  assert.equal(next.theme, 'dark')
  assert.equal(next.statusLine.type, 'command')
  assert.match(next.statusLine.command, /^node ".*footer-info\.js"$/)
  assert.equal(next.statusLine.refreshInterval, 2)
})

test('a statusLine of someone else is never replaced without --force', () => {
  const settings = { statusLine: { type: 'command', command: 'my-own-line.sh' } }
  assert.throws(() => plan(settings, parseArgs([]), SCRIPT), /--force/)
  assert.match(plan(settings, parseArgs(['--force']), SCRIPT).next.statusLine.command, /footer-info\.js/)
})

test('uninstall removes only this statusLine', () => {
  const ours = { theme: 'dark', statusLine: { type: 'command', command: 'node "/x/footer-info.js"' } }
  assert.deepEqual(plan(ours, parseArgs(['--uninstall'])).next, { theme: 'dark' })

  const theirs = { statusLine: { type: 'command', command: 'my-own-line.sh' } }
  assert.deepEqual(plan(theirs, parseArgs(['--uninstall'])).next, theirs)
})

test('end to end in a scratch config dir: backup, write, idempotent, uninstall', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'footer-info-'))
  const file = path.join(dir, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark' }, null, 2) + '\n')

  assert.equal(install(dir).status, 0)
  const installed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(installed.theme, 'dark')
  assert.match(installed.statusLine.command, /footer-info\.js/)
  assert.equal(fs.readdirSync(dir).filter(name => name.includes('.bak-footer-info-')).length, 1)

  const again = install(dir)
  assert.equal(again.status, 0)
  assert.match(again.stdout, /unchanged/)

  assert.equal(install(dir, '--uninstall').status, 0)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'dark' })

  fs.writeFileSync(file, '{broken')
  const broken = install(dir)
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /not valid JSON, left untouched/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken')

  fs.rmSync(dir, { recursive: true, force: true })
})
