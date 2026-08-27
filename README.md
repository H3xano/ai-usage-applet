# AI Usage

A Cinnamon panel applet that shows AI coding-assistant usage limits at a glance,
with a click-through popup for detail. Supports **Claude** and **Antigravity**
(`agy` CLI); pick one in the applet settings.

![screenshot](spices/ai-usage@h3xano/screenshot.png)

## Providers

- **Claude** (default) — reads `~/.claude/.credentials.json` and calls the
  Anthropic OAuth usage endpoint.
- **Antigravity** — shells out to `agy -p "/usage" --output-format json`. Needs
  the [`agy`](https://antigravity.google) CLI installed and signed in; the
  applet spawns it once per poll (default every 5 min) and caches the result
  for 60s. Set **Path to the agy binary** in settings if `agy` is not on the
  panel process's `$PATH`.

## Features

- Panel widget with the session usage percentage and reset countdown
  (`42% · 1h30m`), color-coded: normal / warning (≥50%) / critical (≥80%)
- Panel tooltip summarising session, weekly and per-model usage, reset times,
  and when the data was last refreshed
- Popup menu with:
  - Session and weekly gauges (percentage, reset countdown, progress bar)
  - Per-model gauges when the API reports them
  - Extra-usage block (spend / cap / balance, and whether it is enabled)
  - Plan tier and "binding limit" indicators
  - A "Refresh now" item that bypasses the cache
- Stale-but-cached data is shown greyed out on a transient network error rather
  than blanking the UI
- Configurable poll interval (60–3600s, default 300s)
- Persistent rate-limit guard: the applet will not call the Anthropic API more
  than once per 60s even across Cinnamon restarts, to avoid HTTP 429
- Custom credentials path support

## Requirements

### Claude provider

- [Claude Code](https://claude.com/claude-code) installed and logged in — it
  writes the OAuth credentials this applet reads from
  `~/.claude/.credentials.json`. Alternatively, point the applet at a custom
  credentials file in its settings.
- Long-lived API keys (`claude setup-token`) are **not** supported. Revert to a
  normal token by deleting the credentials file and running `/login`.
- Internet access for `https://api.anthropic.com/api/oauth/usage`.

### Antigravity provider

- The [`agy`](https://antigravity.google) CLI installed and signed in
  (`agy -p "/usage"` should print your limits).

## Installation

### From Cinnamon Settings (recommended, once published)

1. Cinnamon Settings → Applets → Download tab
2. Search for "AI Usage", click Install
3. Enable it in the Manage tab

### Manual

```sh
./install.sh
```

This copies the applet to `~/.local/share/cinnamon/applets/ai-usage@h3xano`.
Then enable it in Cinnamon Settings → Applets.

## Development

Pure-GJS library and provider modules under `lib/` and `providers/` are tested
standalone with `gjs`, outside a live Cinnamon session:

```sh
for f in test/**/*.test.js test/*.test.js; do gjs "$f"; done
```

Full UI verification needs a Cinnamon reload (`Alt+F2` → `r` on X11).

## Packaging for Cinnamon Spices

`./package.sh` assembles the `spices/ai-usage@h3xano/` tree in the layout the
[cinnamon-spices-applets](https://github.com/linuxmint/cinnamon-spices-applets)
repo expects. A real `screenshot.png` from a running panel still has to be added
by hand — see `spices/ai-usage@h3xano/SCREENSHOT.md`.

## Roadmap

- Translations (`_()` wrapping + `.pot`) — planned for 1.1
- Additional providers (Codex, GLM, OpenRouter)

## License

GPL-3.0. See [LICENSE](LICENSE).
