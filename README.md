# claude-mods

Two things for Claude Code that say what it costs you:

- **[footer-info](#footer-info-status-line)**, a status line: when your pace would use up your
  subscription's 5-hour or weekly limit before it resets, how long the prompt cache stays warm, and
  the session's model, live reasoning effort and context fill. It takes three commands to
  [install](#install-on-a-machine).
- **[receipt](#receipt-mod)**, a mod: under every answer, how long it took, about what it cost and
  what the money went on. It takes one command to install.

![The status line in Claude Code: its left and right parts stacked, each part labeled](statusline/footer-info.png)

![The receipt under an answer in Claude Code and the switch in the status line, each part labeled](plugins/receipt/receipt.png)

They are my Claude Code customizations, shared between my machines. Each works without the other.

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
- **ctx**: input tokens of the last response over the model's context window, colored by fill:
  green under 50%, yellow under 80%, red from 80%. It reads `-` before the first response and
  right after `/compact`.

The colors are Claude Code's dark theme. Claude Code re-runs the line on its own events (a new
message, a change in the model picker, ...) and, as `install.js` sets it up, every 2 seconds besides.

### Install on a machine

Needs Node.js 18 or newer.

Tried on Windows 11 only, with Node 24. Nothing in it is Windows-specific: it uses Node's own file
and path functions and checks no platform. Still, macOS and Linux are untried, so an issue saying
how it went there is welcome.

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

## receipt mod

One line under every answer: how long it took, about what it cost, and what the money went on.

```
∷ receipt: waiting for 2 background agents · ≈$0.42 · new text 61%, answer 27%, history 12%
∷ receipt: 3m 12s · done 2:27 PM · ≈$2.00 · answer 46%, history 35%, new text 19%
∷ receipt: 56m 3s · done 9:05 AM · ≈$10.00 in all · agents 68%: Explore 27%, general-purpose 21%, others 20% · history 18% · rest 14%
∷ receipt: 6m 20s · done 8:54 AM · ≈$5.00 · cache rebuild 70%: the chat sat idle for 3h · history 20% · rest 10%
```

To install it, in Claude Code:

```
/plugin install receipt --marketplace cppmyjob/claude-mods
```

- **3m 12s · done 2:27 PM**: how long it took from your question to the end of the work, background
  agents included, and when that was. An answer that leaves agents at work names them instead. The
  receipt takes the place of Claude Code's own line that says so (`Baked for 3m 12s`), which ctrl+o
  still shows;
- **≈$**: Claude Code's own estimate at API prices for what was spent since the last receipt. The
  answer that ends background work has the sum since your question instead: `≈$10.00 in all`. On a
  subscription it says how large the answer was, not what you pay;
- **agents**: subagents, by type. `background work` is a workflow's agents and Claude Code's own;
- **history**: reading the chat so far again, which every step does;
- **cache rebuild**: writing it to the prompt cache again once the cache is lost, which costs 40
  times as much as reading it (Opus 5.6). Where the cause is known the line names it: a pause, a
  switched model, the server;
- **new text**: what came into the chat, such as your message, files and command output;
- **answer**: what Claude wrote, its thinking included;
- **5h / 7d +N%**: how far your limit moved, for accounts that report one. Other sessions running at
  the same time move it too.

The largest part says why once it took half of an answer worth a dollar or more. The line is not
sent to the model, so it costs nothing.

The split needs the model's price. For a model newer than the mod the line has the sum and the
agents alone, until `plugins/receipt/hooks/prices.ts` lists it.

### Display modes

The status line shows the mode and the key that switches it: `receipt full (ctrl+x v)`. It joins the
status line you have, this repository's or another, or stands there alone; on a narrow terminal it
takes a row of its own.

| Mode | Under an answer |
| --- | --- |
| `full` | the time, the sum and what it went on |
| `short` | the time and the sum |
| `off` | Claude Code's own line; the row that offers to compact is gone too |

A switch changes every receipt on the screen at once, and holds in later sessions too. `/receipt`
switches as well, and `/receipt short` goes straight to one.

### A large chat

From 300k tokens of chat on, a row above the prompt offers to compact it: `[ Compact now ]`, or
`[ Later ]`, which hides the row until the chat has grown by another 100k. The mod never compacts on
its own. The size is the mod's `compactAt` option; 0 turns the row off.

Tried in the terminal on Windows 11 with Claude Code 2.1.357; other systems, the desktop app and the
editors are untried.

## What is in this repository

| File | Does |
| --- | --- |
| `statusline/footer-info.js` | The status line: reads the session JSON Claude Code writes to stdin and prints the colored line, the left part at the left and the right part at the right end of `COLUMNS`. Keeps the 5-hour history in `<temp>/claude-footer-info/five-hour.json`. Broken input prints an error on the line instead of going blank. |
| `install.js` | Points `statusLine` in `settings.json` at the script above, after a backup. Leaves every other setting as it was, never replaces someone else's `statusLine` without `--force`, and refuses a `settings.json` that is not valid JSON. |
| `statusline/footer-info.test.js`, `install.test.js` | Tests for both: `node --test` |
| `plugins/receipt` | The receipt mod: `hooks/register.tsx` listens to Claude Code and draws the row, `hooks/receipt.ts` counts and words the line, `hooks/switch.ts` adds the mode to the status line, `hooks/prices.ts` holds the list prices. Its tests: `claude plugin test plugins/receipt` |
| `.claude-plugin/marketplace.json` | Lets `/plugin install` find the mod. |
| `statusline/footer-info.png` | The first picture at the top of this README: a real screenshot of the line, cut in two and labeled. |
| `plugins/receipt/receipt.png` | The second one: the text and colors of a real session's terminal, cut to fit and labeled. |
