# claude-mods

Personal Claude Code customizations, shared between my machines through this repository.

## footer-info status line

A line at the bottom of the Claude Code screen, right-aligned and always in view:

```
claude-opus-5-5 · effort max · ctx 160k/1M (16%)
```

- **model**: the session's model id, bold, in Claude orange;
- **effort**: the session's live reasoning effort, in lilac. It includes `max`, which the model
  picker (alt+p) and `/effort` keep for the current session only and never write to settings;
- **ctx**: input tokens of the last response over the model's context window, colored by fill:
  green under 50%, yellow under 80%, red from 80%. It reads `-` before the first response and
  right after `/compact`.

The colors are Claude Code's dark theme. Claude Code re-runs the line on its own events (a new
message, a change in the model picker, ...) and, as `install.js` sets it up, every 2 seconds besides.

### Install on a machine

Needs Node.js 18 or newer.

```
git clone https://github.com/cppmyjob/claude-mods.git
cd claude-mods
node install.js
```

`install.js` backs `settings.json` up next to itself, then sets its `statusLine` to run
`statusline/footer-info.js` from this folder. The line shows up within 2 seconds, in every open
session, with no restart.

| Command | Effect |
| --- | --- |
| `node install.js --interval N` | re-run the line every N seconds besides the events (default 2) |
| `node install.js --force` | replace a `statusLine` that is not this one |
| `node install.js --uninstall` | remove the `statusLine`, only if it is this one |

Settings are `$CLAUDE_CONFIG_DIR/settings.json`, or `~/.claude/settings.json`.

**Update:** `git pull` in this folder; the settings already point here. **Moved the folder:** run
`node install.js` again.

### Options

Set these in the `env` block of `settings.json`:

| Variable | Effect |
| --- | --- |
| `FOOTER_INFO_MARGIN` | cells left free at the right end (default 4) |
| `NO_COLOR` | any value turns the colors off |

### Why this is not a mod

It started as a Claude Code mod (a hooks module drawing in the prompt footer; the first two commits
of this repository). A mod could not do the one thing that mattered:

- **It cannot see `max` effort.** The mods API has no way to read the session's current effort
  ([anthropics/claude-code#101797](https://github.com/anthropics/claude-code/issues/101797), open).
  A mod reads the persisted `effortLevel` and `modelSettings` from settings, and the effort of a
  request once it is sent. `max` is session-only by design, never written to settings, so a mod
  shows the old level until the next message.
- **The status line sees it.** Claude Code hands a `statusLine` command the session's live
  `effort.level` on stdin, `max` included. Measured: the line got `max` 0.15 s after it was picked
  in alt+p.
- **A plugin cannot install a status line.** Of the settings a plugin ships, Claude Code applies
  only `agent` and `subagentStatusLine`. That is why installing takes a clone and `install.js`, not
  one `/plugin install` line.

### What is in this repository

| File | Does |
| --- | --- |
| `statusline/footer-info.js` | The status line: reads the session JSON Claude Code writes to stdin, prints the colored line right-aligned to `COLUMNS`. Broken input prints an error on the line instead of going blank. |
| `install.js` | Points `statusLine` in `settings.json` at the script above, after a backup. Leaves every other setting as it was, never replaces someone else's `statusLine` without `--force`, and refuses a `settings.json` that is not valid JSON. |
| `statusline/footer-info.test.js`, `install.test.js` | Tests for both: `node --test` |
