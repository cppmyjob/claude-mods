# claude-mods

A status line for Claude Code: when your pace would use up your subscription's 5-hour or weekly
limit before it resets, how long the prompt cache stays warm, and the session's model, live
reasoning effort and context fill. It takes three commands to [install](#install-on-a-machine).

![The status line in Claude Code: its left and right parts stacked, each part labeled](statusline/footer-info.png)

On my blog: [why I made it](https://nomagic.dev/posts/claude-code-status-line/).

The repository holds my Claude Code customizations, shared between my machines; for now, this
status line.

## footer-info status line

A line at the bottom of the Claude Code screen, always in view:

```
5h 40% → 100% ~12:00 (resets 14:00) · 7d 27% · cache 57m        claude-opus-5-5 · effort max · ctx 160k/1M (16%)
```

On the left, what is about to cost you:

- **5h / 7d**: how much of your claude.ai subscription's 5-hour and weekly limits is used, as a
  traffic light, and when the 5-hour window resets. When your pace would use a limit up **before**
  it resets, the line says when, in red: `→ 100% ~12:00`. The 5-hour pace is that of the last half
  hour (the window's average until there are five minutes of history); the weekly pace is the
  week's average. The 5-hour history is a small file in the temp folder, shared by every session on
  the machine, since they draw on one limit. Shown for Pro and Max subscriptions, which are the ones
  Claude Code reports limits for;
- **cache**: how long the prompt cache stays warm, yellow in its last 5 minutes. Once it is cold,
  red with the tokens the next message has to write to the cache again, `cache cold (377k)`: with a
  large context, reply before it goes cold.

On the right, the session:

- **model**: the session's model id, bold, in Claude orange;
- **effort**: the session's live reasoning effort, in lilac. It includes `max`, which the model
  picker (alt+p) and `/effort` keep for the current session only and never write to settings;
- **ctx**: input tokens of the last response, and how full the context is: green under 50%, yellow
  under 80%, red from 80%. The percentage is Claude Code's own and counts up to the point where it
  compacts the conversation, 400k tokens by default on a model with a 1M window: `300k (75%)`. Where
  that point is the whole window, as after `/autocompact 1m`, the window is named too:
  `316k/1M (32%)`. It reads `-` before the first response and right after `/compact`.

The colors are Claude Code's dark theme. Claude Code re-runs the line on its own events (a new
message, a change in the model picker, ...) and, as `install.js` sets it up, every 2 seconds besides.

### Install on a machine

Needs Node.js 18 or newer.

Tried on Windows 11 with Node 24. On Linux, with Node 18, the tests and the installer pass, but the
line has not been seen inside Claude Code there. macOS is untried, so an issue saying how it went is
welcome.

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
  ([anthropics/claude-code#101797](https://github.com/anthropics/claude-code/issues/101797), closed as
  stale).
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
| `statusline/footer-info.js` | The status line: reads the session JSON Claude Code writes to stdin and prints the colored line, the left part at the left and the right part at the right end of `COLUMNS`. Keeps the 5-hour history in `<temp>/claude-footer-info/five-hour.json`. Broken input prints an error on the line instead of going blank. |
| `install.js` | Points `statusLine` in `settings.json` at the script above, after a backup. Leaves every other setting as it was, never replaces someone else's `statusLine` without `--force`, and refuses a `settings.json` that is not valid JSON. |
| `statusline/footer-info.test.js`, `install.test.js` | Tests for both: `node --test` |
| `statusline/footer-info.png` | The picture at the top of this README: a real screenshot of the line, cut in two and labeled. |
