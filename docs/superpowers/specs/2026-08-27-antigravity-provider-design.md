# Antigravity (`agy` CLI) provider — design

Date: 2026-08-27
Status: approved for planning

## Goal

Let the applet show usage limits for **Google Antigravity** (the `agy` CLI),
selectable as an alternative to the existing Claude provider. The user picks
one provider in settings; the panel and popup then reflect that provider.

## Background / investigation findings

- `agy` is the CLI for Google Antigravity. It manages its own OAuth
  (token stored in `~/.config/Antigravity/User/globalStorage/state.vscdb`,
  refreshed by the app / CLI itself).
- Antigravity exposes **no usable public usage REST endpoint**. Probing
  `cloudcode-pa.googleapis.com/v1internal:*` gave 404 (`fetchQuotaStatus`),
  403 (`fetchUserInfo`), or tier-only data (`loadCodeAssist`). The local
  `userStatusProtoBinaryBase64` blob has tier + static limits but **no live
  usage or reset times**.
- **`agy` has a `/usage` slash command** that works non-interactively and
  emits structured JSON:

  ```
  agy -p "/usage" --output-format json
  ```

  Response (trimmed):

  ```json
  {
    "status": "SUCCESS",
    "command": {
      "name": "usage",
      "data": {
        "description": "Within each group, models share a weekly limit and a 5-hour limit ...",
        "groups": [
          {
            "name": "Gemini Models",
            "description": "Models within this group: Gemini Flash, Gemini Pro",
            "buckets": [
              { "id": "gemini-weekly", "name": "Weekly Limit Remaining",
                "window": "weekly", "remaining_fraction": 0.9999,
                "reset_time": "2026-09-03T12:26:28Z",
                "description": "You have used some of your weekly limit, it will fully refresh in 6 days, 22 hours." },
              { "id": "gemini-5h", "name": "Five Hour Limit Remaining",
                "window": "5h", "remaining_fraction": 0.9995,
                "reset_time": "2026-08-27T17:26:28Z", "description": "..." }
            ]
          },
          {
            "name": "Claude and GPT models",
            "description": "Models within this group: Claude Opus, Claude Sonnet, GPT-OSS",
            "buckets": [
              { "id": "3p-weekly", "window": "weekly", "remaining_fraction": 1,
                "reset_time": "2026-09-03T14:06:22Z" },
              { "id": "3p-5h", "window": "5h", "remaining_fraction": 1,
                "reset_time": "2026-08-27T19:06:22Z" }
            ]
          }
        ]
      }
    }
  }
  ```

This `/usage` command is the whole interface. No token handling, no
reverse-engineering, no protobuf.

## Scope

In scope:

- A `provider` setting (`claude` | `antigravity`, default `claude`).
- `providers/antigravity.js` that shells out to `agy -p "/usage" --output-format json`,
  parses it, and returns the applet's normalized result shape.
- A GJS subprocess runner (`lib/agy.js`) used only by the real applet wiring;
  the provider takes an injectable runner so it stays unit-testable.
- An optional `agy-path` setting for when `agy` is not on the applet's `$PATH`.
- Version bump, CHANGELOG, README, regenerated `spices/` tree.

Out of scope (YAGNI):

- Showing both providers at once.
- Any OAuth / `state.vscdb` / private-API work.
- A per-provider poll interval (the single `poll-interval` applies).
- Antigravity plan/tier display (`/usage` JSON has no tier string).
- Spend/extra-usage block (no equivalent concept).

## Architecture

The applet is already provider-shaped: `applet.js` keeps `PROVIDERS`, loops
over it in `_render` / `_renderProviderSection`, and each provider is
`{ id, label, fetchUsage(deps) → normalizedResult }`. Two changes make it
genuinely multi-provider-capable while still showing exactly one:

1. `PROVIDERS` becomes a one-element array chosen by the `provider` setting.
2. `_render` stops hard-coding `_lastResults[0]` as "claudeResult" — it uses
   `PROVIDERS[0]` / `_lastResults[0]` generically (rename only; the panel and
   tooltip already only ever describe one provider).

### `providers/antigravity.js`

```
fetchUsage(deps) -> result
  deps: { cachePath, now, force, cacheTtlMs = 60000,
          runUsage,                 // injected; () => Promise<string stdout>
          readCacheFn, writeCacheFn }
```

Flow (mirrors `providers/claude.js` minus credentials/throttle):

1. If `!force` and fresh cache exists → return it.
2. `const stdout = await runUsage()` — reject/throw handled below.
3. `JSON.parse`; verify `status === "SUCCESS"` and
   `command.data.groups` is a non-empty array, else
   `{ ok:false, stale:false, error:"unexpected_response" }` (or return stale
   cache flagged, matching claude.js).
4. `normalizeUsage(json)` → cache on success, set `fetchedAt = now`.
5. On any thrown error (spawn failure, timeout, non-zero exit, bad JSON):
   return stale cache flagged `error:"command_error"` if present, else
   `{ ok:false, stale:false, error }` where `error` is one of
   `agy_not_found` | `command_error` | `timeout`.

### `normalizeUsage(json)` mapping

For each `group`, for each `bucket`:

- `used% = round((1 - bucket.remaining_fraction) * 100)` → `gauge.percent`
- `resetAt = Date.parse(bucket.reset_time)` → `gauge.resetAt`
- label = `"<group short name> · <window label>"`, e.g. `"Gemini · 5h"`,
  `"Claude/GPT · weekly"`. Group short name: strip `" Models"` /
  `" models"`; map `"Claude and GPT"` → `"Claude/GPT"`.

Result:

- `result.session` = the `5h` bucket with the **highest** `percent`
  (most constrained) — drives panel text & severity color.
- `result.weekly` = the `weekly` bucket with the highest `percent`.
- `result.perModel` = all buckets as `{ name, percent, resetAt }`, in
  group-then-window order, so the popup lists every bucket explicitly.
- `result.ok = true`; no `plan`, no `spending`.

`formatPanelText` / `formatTooltip` / `worstSeverity` / `_renderProviderSection`
consume this unchanged. `_renderProviderSection` already renders
`session`, `weekly`, then each `perModel` gauge — for Antigravity the
`session`/`weekly` rows double as an "at a glance worst bucket" summary and
the `perModel` rows give the per-group breakdown. Acceptable minor
redundancy; no UI code changes.

### `lib/agy.js` (GJS only, not unit-tested)

```
runUsage({ agyPath, timeoutMs = 30000 }) -> Promise<string>
```

- Resolve binary: `agyPath` if set, else `GLib.find_program_in_path('agy')`,
  else `~/.local/bin/agy`. If none exists → reject `new Error('agy_not_found')`.
- `Gio.Subprocess` with `STDOUT_PIPE | STDERR_PIPE`, argv
  `[bin, '-p', '/usage', '--output-format', 'json']`.
- `communicate_utf8_async`; on non-zero exit reject `Error('command_error')`.
- Guard with a `GLib.timeout_add` that calls `proc.force_exit()` and rejects
  `Error('timeout')`.

### `applet.js` wiring

- `require` both providers; `const ALL = { claude: claudeProvider, antigravity: antigravityProvider }`.
- `this._providerId = 'claude'` field; bind `provider` setting IN with a
  callback that rebuilds `this._providers = [ALL[this._providerId] || ALL.claude]`
  and triggers `_poll(true)`.
- Build `deps` per provider in `_poll`: keep the existing Claude deps; for
  `antigravity` pass `runUsage: () => runUsage({ agyPath: this._agyPath, timeoutMs: 30000 })`
  and `cachePath` `usage-antigravity.json`. Simplest: compute a
  `depsFor(p)` helper.
- `_render`: replace `claudeResult` naming with `result = this._lastResults[0]`
  and `this._providers[0].label` in the tooltip call.
- Bind optional `agy-path` setting IN to `this._agyPath` (re-poll on change).

### `settings-schema.json`

Add before `poll-interval`:

```json
"provider": {
  "type": "combobox",
  "default": "claude",
  "description": "Which service to show usage for",
  "options": { "Claude": "claude", "Antigravity (agy CLI)": "antigravity" }
},
```

Add after `credentials-path`:

```json
"agy-path": {
  "type": "entry",
  "default": "",
  "description": "Path to the agy binary",
  "tooltip": "Leave empty to auto-detect (uses $PATH, then ~/.local/bin/agy). Only used when the provider is Antigravity."
}
```

(Cinnamon shows all keys regardless of provider; tooltips note applicability.
A conditional-visibility `dependency` can be added later if desired.)

## Error handling

| Situation | `error` value | UI |
|---|---|---|
| `agy` binary not found | `agy_not_found` | "Unavailable: Agy Not Found" |
| non-zero exit / not signed in | `command_error` | "Unavailable: Command Error" |
| runs too long | `timeout` | "Unavailable: Timeout" |
| output not the expected shape | `unexpected_response` | "Unavailable: Unexpected Response" |
| any of the above but a cache exists | same, `stale:true` | cached gauges + amber "last refresh failed" note |

`titleCaseWord` in `lib/format.js` already renders these snake_case codes.

## Testing

- `test/providers/antigravity.test.js` (node, like `claude.test.js`):
  - fixture = the real captured `/usage` JSON (checked in as a string).
  - `normalizeUsage` maps buckets → `percent` (used%), `resetAt`, labels;
    `session`/`weekly` pick the most-constrained bucket; `perModel` lists all.
  - `fetchUsage` with a fake `runUsage`: success caches & returns `ok`;
    thrown `Error('timeout')` with no cache → `{ok:false,error:'timeout'}`;
    thrown error with cache → stale cache flagged.
  - malformed JSON / `status !== SUCCESS` → `unexpected_response`.
- No test for `lib/agy.js` (pure GJS/`Gio.Subprocess`); keep it a thin shim.
- Manual: `./install.sh`, set provider = Antigravity, confirm panel + popup
  against `agy -p "/usage"`.

## Files touched

- new: `providers/antigravity.js`, `lib/agy.js`, `test/providers/antigravity.test.js`
- edit: `applet.js`, `settings-schema.json`, `metadata.json` (1.0.0 → 1.1.0),
  `CHANGELOG.md`, `README.md`
- regenerate: `spices/ai-usage@h3xano/` via `./package.sh`

## Risks

- **Best-effort, accepted by user.** `agy`'s `/usage` JSON shape is not a
  documented contract; a future `agy` release could change field names or
  drop `--output-format json`. Failure is graceful (falls back to cache, then
  to an "Unavailable" row) — it never breaks the Claude provider or the panel.
- Spawning the full `agy` binary every poll is heavier than an HTTP GET
  (~seconds, one child process). Mitigated by the 60s result cache and the
  300s default poll interval; documented in the README.
