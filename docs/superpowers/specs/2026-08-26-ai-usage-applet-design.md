# AI Usage Applet — Design

Date: 2026-08-26

## Purpose

A Cinnamon panel applet that shows AI account usage stats (session/weekly
limits, per-model quotas, spending) at a glance, with a click-through popup
menu for detail. Ported in spirit from Waybar widgets like
[claudebar](https://github.com/mryll/claudebar) and
[ai-usagebar](https://github.com/akitaonrails/ai-usagebar), which serve the
same purpose on Hyprland/Waybar setups — this brings the same idea to
Cinnamon (Linux Mint's default desktop, also usable on any Cinnamon
install).

Scope for this iteration: Claude only. The design leaves room to add more
providers (Codex, GLM, OpenRouter, etc.) later without reworking the
applet.

## Non-goals

- No Omarchy/pywal theme integration — uses Cinnamon's own theme, plus a
  small fixed palette for gauge colors so it's legible in light or dark.
- No dependency on external binaries (claudebar, curl, jq) — all logic is
  reimplemented in GJS.
- No multi-provider UI polish beyond having a section per provider — that's
  a later iteration's problem once a second provider exists.

## Architecture

Standard Cinnamon xlet layout, installed to
`~/.local/share/cinnamon/applets/ai-usage@<uuid>/`:

```
metadata.json          # applet id, name, icon
applet.js              # panel icon/label + popup menu, polling timer
settings-schema.json   # refresh interval, toggles (Cinnamon's native settings UI)
lib/
  credentials.js       # reads ~/.claude/.credentials.json, refreshes OAuth token when <5min left
  cache.js             # reads/writes ~/.cache/ai-usage-applet/usage.json, 60s TTL
  theme.js             # fixed 4-stop gauge palette (low/mid/high/critical), theme-agnostic
providers/
  claude.js            # fetchUsage() -> normalized {session, weekly, perModel[], spending}
```

`applet.js` never talks to credentials or the network directly. It polls a
small provider registry (currently just `[claude]`) on a timer (default
300s — Anthropic's usage endpoint rate-limits more aggressive polling) and
renders whatever normalized shape each provider returns. Each provider
fails independently; a broken provider never breaks the applet or other
providers.

## Provider contract

```js
{
  id: 'claude',
  label: 'Claude',
  fetchUsage(): Promise<UsageResult>
}

UsageResult = {
  ok: boolean,
  stale: boolean,
  session?: { percent, resetAt },
  weekly?: { percent, resetAt },
  perModel?: [{ name, percent, resetAt }],
  spending?: { monthlySpend, prepaidBalance, monthlyCap },
  error?: 'not_connected' | 'refresh_failed' | 'network_error',
}
```

Adding a future provider means dropping in `providers/<name>.js` with this
same contract and registering it in `applet.js` — no changes to rendering
logic.

## Data flow (Claude provider)

On each poll:

1. `credentials.js` reads `~/.claude/.credentials.json`. If `expires_at` is
   under 5 minutes away, it POSTs a refresh to Anthropic's OAuth token
   endpoint and rewrites the file, guarded by a simple lockfile (GJS has no
   native `flock`).
2. `providers/claude.js` calls `GET api.anthropic.com/api/oauth/usage` with
   the bearer token, via GJS's `imports.gi.Soup` (available in the
   Cinnamon/Cjs runtime — no `curl` dependency needed).
3. The response is normalized into `UsageResult` and written through
   `cache.js` (60s TTL), so reopening the popup menu within a minute
   doesn't refetch.
4. If no credentials file exists, `fetchUsage()` resolves
   `{ ok: false, error: 'not_connected' }` rather than throwing.

## UI

- **Panel widget**: `Applet.TextIconApplet` — small icon + compact text
  like `42% · 1h30m` (session usage, the most time-sensitive number). Icon
  swaps between normal/warning/critical glyphs based on the worst active
  gauge.
- **Popup menu** (click): a `PopupMenu.PopupMenuSection` per provider,
  containing:
  - Session gauge (%, reset countdown)
  - Weekly gauge (%, reset countdown)
  - Per-model gauges, if the API reports them
  - Spending line (monthly spend / prepaid balance / cap), if present
  - Each gauge is a thin `St.BoxLayout` bar (filled `St.Bin` sized via
    inline style percentage), colored via `theme.js`'s 4-stop palette
    (green→yellow→orange→red at 0/50/75/90%)
  - A "Refresh now" item at the bottom that force-bypasses the cache
- **Not-connected / error state**: panel shows a muted icon + "–"; menu
  shows one line explaining why (`not_connected`, `refresh_failed`,
  `network_error`), with last-known-good stats grayed out underneath if
  the cache has stale data.

## Error handling

- All failures are caught per-provider inside `fetchUsage()`.
- Stale-but-cached data is shown grayed out rather than blanking the UI on
  a transient network error.

## Testing & installation

- `lib/` and `providers/` are plain GJS modules, smoke-testable standalone
  with `gjs -m` outside Cinnamon for fast iteration on credential/API/cache
  logic.
- Full UI verification requires an actual Cinnamon reload (`cinnamon
  --replace &`, or `Alt+F2 r` on X11) to check panel/menu rendering.
- Install: symlink or copy the xlet folder into
  `~/.local/share/cinnamon/applets/`, enable via Cinnamon Settings →
  Applets.
