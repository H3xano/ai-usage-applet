# Changelog

## 1.1.0

- Provider setting: choose **Claude** or **Antigravity** (`agy` CLI). The
  panel and popup show usage for the selected service.
- Antigravity usage is read via `agy -p "/usage" --output-format json`
  (weekly + 5-hour limits for the "Gemini" and "Claude and GPT" model
  groups). Requires the `agy` CLI installed and signed in.
- New `agy-path` setting to point at the `agy` binary when it isn't on the
  applet's `$PATH`.

## 1.0.0

Initial release.

- Panel widget: session usage percentage + reset countdown, color-coded
  (warning ≥50%, critical ≥80%)
- Panel tooltip with session / weekly / per-model usage, reset times, and
  last-updated time
- Popup menu: session, weekly and per-model gauges with progress bars;
  extra-usage block (spend / cap / balance / enabled state); plan tier and
  binding-limit indicators; "Refresh now"
- Stale-cache fallback on transient network errors
- Configurable poll interval (60–3600s)
- Persistent rate-limit guard against HTTP 429 (min 60s between API calls,
  survives Cinnamon restarts)
- Custom credentials path setting
- Soup 2 / Soup 3 detection for older Cinnamon
