# claude-mods

Personal Claude Code customizations.

## footer-info status line

One line under the prompt, always in view:

```
claude-opus-5-5 · effort max · ctx 160k/1M (16%)
```

- **model**: `model.id`, bold, in Claude orange;
- **effort**: the session's live reasoning effort, in lilac. It includes `max`, which the model
  picker (alt+p) and `/effort` keep for the session only and never write to settings;
- **ctx**: input tokens of the last response over the context window, colored by fill: green under
  50%, yellow under 80%, red from 80%. It reads `-` before the first response and right after
  `/compact`.

The colors are Claude Code's dark theme. Set `NO_COLOR=1` to turn them off.

Claude Code re-runs the line on its own events (a new message, a model picker change, ...) and,
as `install.js` sets it, every 2 seconds besides.

### Install

Needs Node.js 18 or newer.

```
git clone https://github.com/cppmyjob/claude-mods.git
cd claude-mods
node install.js
```

`install.js` backs `settings.json` up, then points its `statusLine` at
`statusline/footer-info.js` in this folder. Run it again after moving the folder.

| Option | Effect |
| --- | --- |
| `--interval N` | re-run every N seconds besides the events (default 2) |
| `--force` | replace a `statusLine` that is not this one |
| `--uninstall` | remove the `statusLine`, only if it is this one |

Settings are `$CLAUDE_CONFIG_DIR/settings.json`, or `~/.claude/settings.json`.

### Why a status line and not a mod

The first two commits built this as a Claude Code mod drawn in the prompt footer. A mod cannot read
an effort the session holds without settings (`max`) until the next request is sent:
[anthropics/claude-code#101797](https://github.com/anthropics/claude-code/issues/101797). The
status line's input carries it live.

### Test

```
node --test
```
