# claude-mods

Claude Code mods (function-hook plugins), published as one marketplace.

## footer-info

Pins one line under the prompt, beside the engine's own notices, so it is always in view:

```
Opus 5.5 · effort xhigh · ctx 84k/200k (42%)
```

- **model**: the main loop's model, as `/model` shows it;
- **effort**: what the last request was sent with (any silent downgrade included); after `/effort`
  or a settings change, the new `effortLevel` until the next request;
- **ctx**: input tokens of the last response over the model's context window, as the status line
  counts them; `-` until the first response of a fresh or just-compacted window.

Refreshed every 2 seconds and after every turn of the main loop.

## Install

At the prompt of a terminal session:

```
/plugin install footer-info --marketplace cppmyjob/claude-mods
```

Answer `y` to add the marketplace, then pick the user scope.

From a shell:

```
claude plugin install footer-info --marketplace cppmyjob/claude-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `cppmyjob/claude-mods`, then Add plugin.

## Develop

```
claude plugin validate plugins/footer-info
claude plugin test plugins/footer-info
```
