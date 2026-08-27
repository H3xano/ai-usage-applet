# Antigravity (agy CLI) Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a user-selectable "Antigravity" provider to the applet that shows Antigravity usage limits by shelling out to `agy -p "/usage" --output-format json`.

**Architecture:** The applet is already provider-shaped (`PROVIDERS` array, `provider = { id, label, fetchUsage(deps) }`, normalized result `{ ok, session, weekly, perModel, ... }`). We add a second provider module that spawns the `agy` CLI instead of making an HTTP request, a tiny GJS subprocess helper, and a `provider` setting that selects which single provider is active. The panel/popup rendering already loops over the provider list — only the hard-coded "index 0 is Claude" naming in `_render` changes.

**Tech Stack:** GJS (GNOME JavaScript, gjs 1.80), Cinnamon applet APIs, CommonJS-style modules loaded via Cinnamon's `require()` shim, standalone `gjs` test scripts (no node, no framework — `test/_assert.js` provides `assertEqual`/`assertTrue`).

**Spec:** `docs/superpowers/specs/2026-08-27-antigravity-provider-design.md`

## Global Constraints

- **Module system:** files under `lib/` and `providers/` use `const X = require('./lib/foo')` and `module.exports = { ... }`. The `require()` shim resolves every path against the **repo root** and silently mangles `../`, so always write `require('./lib/foo')` even from inside `providers/` (see `providers/claude.js` for the pattern).
- **No new dependencies.** GJS standard library only (`imports.gi.GLib`, `imports.gi.Gio`).
- **Normalized gauge shape:** `{ percent: <0-100 number, = used %>, resetAt: <epoch ms number|null>, active?: <bool> }`. Result shape: `{ ok: bool, stale: bool, error?: string, session?: gauge, weekly?: gauge, perModel?: [{name, percent, resetAt}], fetchedAt?: number }`.
- **Error codes are snake_case strings** rendered through `titleCaseWord()` in the UI. Antigravity codes: `agy_not_found`, `command_error`, `timeout`, `unexpected_response`.
- **Tests run with:** `for f in test/**/*.test.js test/*.test.js; do gjs "$f"; done` from the repo root. A passing test prints `PASS` and exits 0; a failure prints `FAIL: ...` and exits 1.
- **Version:** `metadata.json` `version` moves `1.0.0` → `1.1.0` as part of this work.
- **Provider `label` copy:** exactly `"Antigravity"` (matches `"Claude"` — single word, no parenthetical).

---

### Task 1: `providers/antigravity.js` — normalize + fetch

**Files:**
- Create: `providers/antigravity.js`
- Test: `test/providers/antigravity.test.js`

**Interfaces:**
- Consumes: `require('./lib/cache')` → `readCache(path, ttlMs, now) -> { data, writtenAt, stale }|null`, `writeCache(path, data, now) -> void`.
- Produces:
  - `normalizeUsage(json) -> result` — maps the parsed `/usage` JSON to the normalized result shape.
  - `fetchUsage(deps) -> Promise<result>` where `deps = { cachePath: string, now: number, force?: bool, cacheTtlMs?: number, runUsage: () => Promise<string>, readCacheFn?, writeCacheFn? }`.
  - `provider = { id: 'antigravity', label: 'Antigravity', fetchUsage }`.
  - `module.exports = { normalizeUsage, fetchUsage, provider }`.

- [ ] **Step 1: Write the failing test**

Create `test/providers/antigravity.test.js`:

```js
const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');
const { normalizeUsage, fetchUsage } = require('./providers/antigravity');

// A structurally-real /usage payload (values chosen so the "worst bucket"
// picks are unambiguous). Bucket order within a group is weekly-then-5h,
// matching what `agy` actually emits.
const USAGE_JSON = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t90%\t2026-09-03T12:26:28Z\n',
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit ...',
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini Flash, Gemini Pro',
          buckets: [
            { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly',
              remaining_fraction: 0.98, reset_time: '2026-09-03T12:26:28Z' },
            { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h',
              remaining_fraction: 0.90, reset_time: '2026-08-27T17:26:28Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS',
          buckets: [
            { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly',
              remaining_fraction: 0.95, reset_time: '2026-09-03T14:06:22Z' },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h',
              remaining_fraction: 0.75, reset_time: '2026-08-27T19:06:22Z' },
          ],
        },
      ],
    },
  },
});

async function main() {
  // --- normalizeUsage ---
  const n = normalizeUsage(JSON.parse(USAGE_JSON));
  assertEqual(n.ok, true, 'normalizeUsage ok');
  assertEqual(n.stale, false, 'normalizeUsage not stale');
  // worst 5h bucket = 3p-5h: (1 - 0.75) * 100 = 25
  assertEqual(n.session.percent, 25, 'session = worst 5h bucket used%');
  assertEqual(n.session.resetAt, Date.parse('2026-08-27T19:06:22Z'), 'session resetAt parsed');
  // worst weekly bucket = 3p-weekly: (1 - 0.95) * 100 = 5
  assertEqual(n.weekly.percent, 5, 'weekly = worst weekly bucket used%');
  assertEqual(n.perModel.length, 4, 'perModel lists every bucket');
  assertEqual(n.perModel[0].name, 'Gemini · weekly', 'perModel[0] label');
  assertEqual(n.perModel[1].name, 'Gemini · 5-hour', 'perModel[1] label');
  assertEqual(n.perModel[2].name, 'Claude/GPT · weekly', 'perModel[2] label');
  assertEqual(n.perModel[3].name, 'Claude/GPT · 5-hour', 'perModel[3] label');
  assertEqual(n.perModel[1].percent, 10, 'perModel gemini 5h used% = 10');

  // --- normalizeUsage rejects bad shapes ---
  assertEqual(normalizeUsage({ status: 'ERROR' }).error, 'unexpected_response', 'non-SUCCESS rejected');
  assertEqual(
    normalizeUsage({ status: 'SUCCESS', command: { data: { groups: [] } } }).error,
    'unexpected_response',
    'empty groups rejected'
  );

  // --- fetchUsage: success path ---
  let wrote = null;
  let r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000,
    runUsage: async () => USAGE_JSON,
    readCacheFn: () => null,
    writeCacheFn: (p, data, now) => { wrote = { p, data, now }; },
  });
  assertEqual(r.ok, true, 'fetchUsage success ok');
  assertEqual(r.fetchedAt, 1000, 'fetchUsage stamps fetchedAt');
  assertTrue(wrote && wrote.data.ok, 'fetchUsage writes normalized result to cache');

  // --- fetchUsage: fresh cache short-circuits, runUsage not called ---
  let ran = false;
  r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000, force: false,
    runUsage: async () => { ran = true; return USAGE_JSON; },
    readCacheFn: () => ({ data: { ok: true, session: { percent: 3 } }, writtenAt: 990, stale: false }),
    writeCacheFn: () => {},
  });
  assertEqual(ran, false, 'fresh cache means no subprocess');
  assertEqual(r.session.percent, 3, 'returns cached data');
  assertEqual(r.fetchedAt, 990, 'cached fetchedAt = writtenAt');

  // --- fetchUsage: force bypasses fresh cache ---
  ran = false;
  r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000, force: true,
    runUsage: async () => { ran = true; return USAGE_JSON; },
    readCacheFn: () => ({ data: { ok: true }, writtenAt: 990, stale: false }),
    writeCacheFn: () => {},
  });
  assertEqual(ran, true, 'force runs the subprocess anyway');

  // --- fetchUsage: runUsage throws, no cache -> error result ---
  r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000,
    runUsage: async () => { throw new Error('timeout'); },
    readCacheFn: () => null,
    writeCacheFn: () => {},
  });
  assertEqual(r.ok, false, 'error result not ok');
  assertEqual(r.error, 'timeout', 'error code from thrown Error.message');

  // --- fetchUsage: runUsage throws, cache present -> stale cache flagged ---
  r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000,
    runUsage: async () => { throw new Error('agy_not_found'); },
    readCacheFn: () => ({ data: { ok: true, session: { percent: 7 } }, writtenAt: 500, stale: true }),
    writeCacheFn: () => {},
  });
  assertEqual(r.ok, true, 'stale cache still ok');
  assertEqual(r.stale, true, 'flagged stale');
  assertEqual(r.error, 'agy_not_found', 'stale cache carries the refresh error');
  assertEqual(r.session.percent, 7, 'stale cache keeps its gauges');

  // --- fetchUsage: bad JSON -> unexpected_response ---
  r = await fetchUsage({
    now: 1000, cachePath: '/unused', cacheTtlMs: 60000,
    runUsage: async () => 'not json{{',
    readCacheFn: () => null,
    writeCacheFn: () => {},
  });
  assertEqual(r.error, 'unexpected_response', 'unparseable output rejected');

  print('PASS');
}

main().catch((e) => {
  printerr(`FAIL: ${e}`);
  imports.system.exit(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `gjs test/providers/antigravity.test.js`
Expected: FAIL — `_require_shim: cannot load .../providers/antigravity.js` (module does not exist yet).

- [ ] **Step 3: Write the implementation**

Create `providers/antigravity.js`:

```js
const { readCache, writeCache } = require('./lib/cache');

const GROUP_SHORT_OVERRIDE = { 'Claude and GPT models': 'Claude/GPT' };

function groupShort(name) {
  const raw = String(name || '').trim();
  if (GROUP_SHORT_OVERRIDE[raw]) return GROUP_SHORT_OVERRIDE[raw];
  return raw.replace(/\s+models?$/i, '') || raw;
}

function windowLabel(win) {
  return win === '5h' ? '5-hour' : 'weekly';
}

function normalizeUsage(json) {
  const data = json && json.command && json.command.data;
  const groups = data && data.groups;
  if (!json || json.status !== 'SUCCESS' || !Array.isArray(groups) || groups.length === 0) {
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const buckets = [];
  for (const g of groups) {
    const short = groupShort(g && g.name);
    const list = (g && g.buckets) || [];
    for (const b of list) {
      if (!b || typeof b.remaining_fraction !== 'number') continue;
      const win = b.window === 'weekly' ? 'weekly' : b.window === '5h' ? '5h' : null;
      if (!win) continue;
      const percent = Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100)));
      buckets.push({
        name: `${short} · ${windowLabel(win)}`,
        window: win,
        percent,
        resetAt: b.reset_time ? Date.parse(b.reset_time) : null,
      });
    }
  }
  if (buckets.length === 0) {
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const worst = (win) => {
    const c = buckets.filter((b) => b.window === win);
    if (!c.length) return null;
    return c.reduce((a, b) => (b.percent > a.percent ? b : a));
  };

  const result = {
    ok: true,
    stale: false,
    perModel: buckets.map((b) => ({ name: b.name, percent: b.percent, resetAt: b.resetAt })),
  };
  const s = worst('5h');
  const w = worst('weekly');
  if (s) result.session = { percent: s.percent, resetAt: s.resetAt };
  if (w) result.weekly = { percent: w.percent, resetAt: w.resetAt };
  return result;
}

async function fetchUsage(deps) {
  const {
    cachePath,
    now,
    force = false,
    cacheTtlMs = 60000,
    runUsage,
    readCacheFn = readCache,
    writeCacheFn = writeCache,
  } = deps;

  const withFetchedAt = (data, fetchedAt) =>
    fetchedAt != null ? { ...data, fetchedAt } : data;

  let cached = null;
  try {
    cached = readCacheFn(cachePath, cacheTtlMs, now);
  } catch (e) {
    cached = null;
  }
  if (!force && cached && !cached.stale) {
    return withFetchedAt(cached.data, cached.writtenAt);
  }

  let stdout;
  try {
    stdout = await runUsage();
  } catch (e) {
    const error = (e && e.message) || 'command_error';
    if (cached) return withFetchedAt({ ...cached.data, stale: true, error }, cached.writtenAt);
    return { ok: false, stale: false, error };
  }

  let json;
  try {
    json = JSON.parse(stdout);
  } catch (e) {
    if (cached) {
      return withFetchedAt({ ...cached.data, stale: true, error: 'unexpected_response' }, cached.writtenAt);
    }
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const result = normalizeUsage(json);
  if (!result.ok) {
    if (cached) {
      return withFetchedAt({ ...cached.data, stale: true, error: result.error }, cached.writtenAt);
    }
    return result;
  }

  try {
    writeCacheFn(cachePath, result, now);
  } catch (e) {
    // cache write failure is non-fatal; still return the fresh result
  }
  result.fetchedAt = now;
  return result;
}

const provider = { id: 'antigravity', label: 'Antigravity', fetchUsage };

module.exports = { normalizeUsage, fetchUsage, provider };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `gjs test/providers/antigravity.test.js`
Expected: prints `PASS`, exit 0.

- [ ] **Step 5: Run the whole suite**

Run: `for f in test/**/*.test.js test/*.test.js; do gjs "$f"; done`
Expected: every line prints `PASS` (no `FAIL:`).

- [ ] **Step 6: Commit**

```bash
git add providers/antigravity.js test/providers/antigravity.test.js
git commit -m "Add antigravity provider: normalize /usage JSON + fetch with cache"
```

---

### Task 2: `lib/agy.js` — subprocess runner

**Files:**
- Create: `lib/agy.js`

**Interfaces:**
- Consumes: `imports.gi.GLib`, `imports.gi.Gio` (GJS built-ins — not `require()`d).
- Produces:
  - `resolveAgy(agyPath: string) -> string|null` — returns the binary path to use, or `null` if none found.
  - `runUsage(opts?: { agyPath?: string, timeoutMs?: number }) -> Promise<string>` — resolves with stdout of `agy -p /usage --output-format json`; rejects with `Error('agy_not_found' | 'command_error' | 'timeout')`.
  - `module.exports = { runUsage, resolveAgy }`.

**Note:** This module uses `Gio.Subprocess` and the GLib main loop, which the standalone `gjs` test harness does not drive. Per the spec it gets **no unit test**; it is verified by the manual smoke check in Step 3 and by Task 3's end-to-end check.

- [ ] **Step 1: Write the implementation**

Create `lib/agy.js`:

```js
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;

// Decide which `agy` binary to run: an explicit override, then $PATH, then
// the default npm-global install location under ~/.local/bin.
function resolveAgy(agyPath) {
  if (agyPath && String(agyPath).trim()) return String(agyPath).trim();
  const onPath = GLib.find_program_in_path('agy');
  if (onPath) return onPath;
  const fallback = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'agy']);
  if (GLib.file_test(fallback, GLib.FileTest.IS_EXECUTABLE)) return fallback;
  return null;
}

// Run `agy -p "/usage" --output-format json` and resolve with its stdout.
// force_exit() after timeoutMs so a hung agent process can't wedge the poll.
function runUsage(opts) {
  const { agyPath = '', timeoutMs = 30000 } = opts || {};
  return new Promise((resolve, reject) => {
    const bin = resolveAgy(agyPath);
    if (!bin) {
      reject(new Error('agy_not_found'));
      return;
    }

    let proc;
    try {
      proc = Gio.Subprocess.new(
        [bin, '-p', '/usage', '--output-format', 'json'],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
      );
    } catch (e) {
      reject(new Error('command_error'));
      return;
    }

    const timer = { id: 0, fired: false };
    timer.id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
      timer.fired = true;
      timer.id = 0;
      try { proc.force_exit(); } catch (e) { /* already gone */ }
      return GLib.SOURCE_REMOVE;
    });

    proc.communicate_utf8_async(null, null, (p, res) => {
      if (timer.id) {
        GLib.source_remove(timer.id);
        timer.id = 0;
      }
      if (timer.fired) {
        reject(new Error('timeout'));
        return;
      }
      let ok, stdout;
      try {
        [ok, stdout] = p.communicate_utf8_finish(res);
      } catch (e) {
        reject(new Error('command_error'));
        return;
      }
      if (!p.get_successful()) {
        reject(new Error('command_error'));
        return;
      }
      resolve(stdout || '');
    });
  });
}

module.exports = { runUsage, resolveAgy };
```

- [ ] **Step 2: Sanity-check the file parses under gjs**

Run:
```bash
gjs -c "imports.searchPath.unshift('test'); const {makeRequire}=imports._require_shim; const r=makeRequire(imports.gi.GLib.get_current_dir()); const m=r('./lib/agy'); print(typeof m.runUsage, typeof m.resolveAgy); print(m.resolveAgy('') || 'null');"
```
Expected: `function function` on the first line, and the second line is either a path ending in `/agy` or `null` — no exceptions.

- [ ] **Step 3: Manual smoke test (only if `agy` is installed and signed in)**

Run:
```bash
gjs -c "
imports.searchPath.unshift('test');
const {makeRequire}=imports._require_shim;
const GLib=imports.gi.GLib;
const r=makeRequire(GLib.get_current_dir());
const {runUsage}=r('./lib/agy');
const loop=GLib.MainLoop.new(null,false);
runUsage({timeoutMs:30000}).then(s=>{print('OK len='+s.length); print(s.slice(0,120)); loop.quit();})
  .catch(e=>{print('ERR '+e.message); loop.quit();});
loop.run();
"
```
Expected: `OK len=<n>` and the first ~120 chars of JSON starting `{"conversation_id"`. If `agy` is not installed: `ERR agy_not_found`. Either is an acceptable pass — it proves the two branches.

- [ ] **Step 4: Commit**

```bash
git add lib/agy.js
git commit -m "Add lib/agy.js: Gio.Subprocess runner for 'agy -p /usage'"
```

---

### Task 3: Wire provider selection into `applet.js` + settings schema

**Files:**
- Modify: `applet.js` (imports ~line 8; constants ~line 29; constructor ~lines 61-100; `_poll` ~lines 114-138; `_render` ~lines 140-147)
- Modify: `settings-schema.json` (whole file)

**Interfaces:**
- Consumes: `require('./providers/antigravity')` → `{ provider }`; `require('./lib/agy')` → `{ runUsage }`; existing `require('./providers/claude')` → `{ provider }`.
- Produces: no new exported API. Runtime behavior: the `provider` setting (`"claude"` | `"antigravity"`) picks the single active provider; `agy-path` setting overrides the binary path for the antigravity provider.

- [ ] **Step 1: Update `settings-schema.json`**

Replace the entire file with:

```json
{
  "provider": {
    "type": "combobox",
    "default": "claude",
    "description": "Service to show usage for",
    "options": {
      "Claude": "claude",
      "Antigravity (agy CLI)": "antigravity"
    }
  },
  "poll-interval": {
    "type": "spinbutton",
    "default": 300,
    "min": 60,
    "max": 3600,
    "step": 30,
    "units": "seconds",
    "description": "How often to refresh usage stats"
  },
  "credentials-path": {
    "type": "entry",
    "default": "",
    "description": "Custom path to the Claude credentials file",
    "tooltip": "Leave empty to use ~/.claude/.credentials.json (written by Claude Code). Set this if your credentials live elsewhere."
  },
  "agy-path": {
    "type": "entry",
    "default": "",
    "description": "Path to the agy binary (Antigravity provider)",
    "tooltip": "Leave empty to auto-detect: $PATH, then ~/.local/bin/agy."
  }
}
```

- [ ] **Step 2: Update `applet.js` imports and provider registry**

Change the import on line 8 from:

```js
const { provider } = require('./providers/claude');
```

to:

```js
const { provider: claudeProvider } = require('./providers/claude');
const { provider: antigravityProvider } = require('./providers/antigravity');
const { runUsage } = require('./lib/agy');
```

Change line 29 from:

```js
const PROVIDERS = [provider];
```

to:

```js
const ALL_PROVIDERS = { claude: claudeProvider, antigravity: antigravityProvider };
```

- [ ] **Step 3: Update the constructor**

In the constructor, change the field defaults block (currently lines ~61-63):

```js
    this._pollSeconds = 300;
    this._credentialsPath = '';
    this._lastResults = [];
```

to:

```js
    this._pollSeconds = 300;
    this._credentialsPath = '';
    this._providerId = 'claude';
    this._agyPath = '';
    this._providers = [ALL_PROVIDERS.claude];
    this._lastResults = [];
```

Inside the `try { this.settings = new Settings.AppletSettings(...) ... }` block, after the existing `credentials-path` binding, add:

```js
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'provider',
        '_providerId',
        () => {
          this._providers = [ALL_PROVIDERS[this._providerId] || ALL_PROVIDERS.claude];
          this._poll(true).catch((e) =>
            global.logError('ai-usage-applet: poll after provider change failed: ' + e)
          );
        },
        null
      );
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'agy-path',
        '_agyPath',
        () =>
          this._poll(true).catch((e) =>
            global.logError('ai-usage-applet: poll after agy-path change failed: ' + e)
          ),
        null
      );
```

Then, immediately after the whole `try/catch` that sets up `this.settings` (right before the closing `}` of the constructor), add:

```js
    // bindProperty sets the field but does not fire the callback, so sync the
    // active provider list from the stored setting. Re-poll only if it isn't
    // the default 'claude' the initial _poll() above already used.
    this._providers = [ALL_PROVIDERS[this._providerId] || ALL_PROVIDERS.claude];
    if (this._providerId !== 'claude') {
      this._poll(true).catch((e) =>
        global.logError('ai-usage-applet: initial provider poll failed: ' + e)
      );
    }
```

- [ ] **Step 4: Update `_poll` to build per-provider deps**

Replace the body of `_poll` (lines ~114-138) with:

```js
  _depsFor(p, now, force) {
    const cachePath = GLib.build_filenamev([CACHE_DIR, `usage-${p.id}.json`]);
    if (p.id === 'antigravity') {
      return {
        now,
        force,
        cachePath,
        runUsage: () => runUsage({ agyPath: this._agyPath, timeoutMs: 30000 }),
      };
    }
    const credentialsPath =
      this._credentialsPath && this._credentialsPath.trim()
        ? this._credentialsPath.trim()
        : DEFAULT_CREDENTIALS_PATH;
    return {
      credentialsPath,
      lockPath: LOCK_PATH,
      throttlePath: THROTTLE_PATH,
      cachePath,
      httpClient: this.httpClient,
      now,
      force,
    };
  }

  async _poll(force = false) {
    const now = Date.now();
    const settled = await Promise.allSettled(
      this._providers.map((p) => p.fetchUsage(this._depsFor(p, now, force)))
    );
    const results = settled.map((s) =>
      s.status === 'fulfilled' ? s.value : { ok: false, stale: false, error: 'network_error' }
    );
    this._lastResults = results;
    this._render(now);
  }
```

- [ ] **Step 5: De-hard-code `_render`**

In `_render` (lines ~140-147), replace:

```js
    const claudeResult = this._lastResults[0] || null;
    this.set_applet_label(formatPanelText(claudeResult, now));

    const severity = worstSeverity(this._lastResults);
    this._applet_label.style = SEVERITY_COLOR[severity] ? `color: ${SEVERITY_COLOR[severity]};` : '';

    this.set_applet_tooltip(formatTooltip(claudeResult, now, provider.label));
```

with:

```js
    const result = this._lastResults[0] || null;
    this.set_applet_label(formatPanelText(result, now));

    const severity = worstSeverity(this._lastResults);
    this._applet_label.style = SEVERITY_COLOR[severity] ? `color: ${SEVERITY_COLOR[severity]};` : '';

    this.set_applet_tooltip(formatTooltip(result, now, this._providers[0].label));
```

In the `GLib.idle_add` callback just below, change `PROVIDERS.forEach((p, i) => {` to `this._providers.forEach((p, i) => {`.

- [ ] **Step 6: Grep for stale references**

Run: `grep -n "PROVIDERS\|claudeResult\|provider\.label\|require('./providers/claude')" applet.js`
Expected: only `ALL_PROVIDERS` and `this._providers` appear — no bare `PROVIDERS`, no `claudeResult`, no `provider.label`, and the claude import now uses `provider: claudeProvider`.

- [ ] **Step 7: Run the test suite (regression)**

Run: `for f in test/**/*.test.js test/*.test.js; do gjs "$f"; done`
Expected: all `PASS`. (`applet.js` itself has no unit test; this confirms nothing else broke.)

- [ ] **Step 8: Manual end-to-end check**

```bash
./install.sh
```
Then in a Cinnamon session: `Alt+F2` → `r`. Open the applet settings, set **Service** to "Antigravity (agy CLI)". Confirm within ~a few seconds the panel shows a `NN% · Xh Ym` figure and the popup lists a header "✦ Antigravity", a "Session"/"Weekly" pair, and four `Gemini · …` / `Claude/GPT · …` gauges. Cross-check the numbers against `agy -p "/usage"`. Switch back to "Claude" and confirm it still works.

If `agy` isn't on the applet's PATH, the popup shows "Unavailable: Agy Not Found" — set the **Path to the agy binary** setting to `~/.local/bin/agy` (expanded) and confirm it recovers.

- [ ] **Step 9: Commit**

```bash
git add applet.js settings-schema.json
git commit -m "Add provider setting; select Claude or Antigravity at runtime"
```

---

### Task 4: Version bump, changelog, README, repackage

**Files:**
- Modify: `metadata.json` (line 5)
- Modify: `CHANGELOG.md` (top)
- Modify: `README.md` (Providers/usage section + Development notes)
- Regenerate: `spices/ai-usage@h3xano/` via `./package.sh`

**Interfaces:** none (docs + packaging only).

- [ ] **Step 1: Bump the version**

In `metadata.json` change `"version": "1.0.0",` to `"version": "1.1.0",`.

- [ ] **Step 2: Add a changelog entry**

In `CHANGELOG.md`, insert directly below the `# Changelog` heading:

```markdown

## 1.1.0

- Provider setting: choose **Claude** or **Antigravity** (`agy` CLI). The
  panel and popup show usage for the selected service.
- Antigravity usage is read via `agy -p "/usage" --output-format json`
  (weekly + 5-hour limits for the "Gemini" and "Claude and GPT" model
  groups). Requires the `agy` CLI installed and signed in.
- New `agy-path` setting to point at the `agy` binary when it isn't on the
  applet's `$PATH`.
```

- [ ] **Step 3: Update the README**

In `README.md`, under the feature/description area near the top, add a short "Providers" note (adjust surrounding prose to fit):

```markdown
### Providers

- **Claude** (default) — reads `~/.claude/.credentials.json` and calls the
  Anthropic OAuth usage endpoint.
- **Antigravity** — shells out to `agy -p "/usage" --output-format json`.
  Needs the [`agy`](https://antigravity.google) CLI installed and signed in;
  the applet spawns it once per poll (default every 5 min) and caches the
  result for 60s. Set **Path to the agy binary** in settings if `agy` isn't
  on the panel process's `$PATH`.

Select the active provider in the applet's settings.
```

If the `## License` section still references icons, leave it as already edited. No other README change required.

- [ ] **Step 4: Regenerate the Spices tree**

Run: `./package.sh`
Expected: `Assembled spices/ai-usage@h3xano`. Then verify the new files rode along:

```bash
test -f spices/ai-usage@h3xano/files/ai-usage@h3xano/providers/antigravity.js && \
test -f spices/ai-usage@h3xano/files/ai-usage@h3xano/lib/agy.js && \
grep -q '"version": "1.1.0"' spices/ai-usage@h3xano/files/ai-usage@h3xano/metadata.json && \
echo OK
```
Expected: `OK`.

- [ ] **Step 5: Run the full test suite one last time**

Run: `for f in test/**/*.test.js test/*.test.js; do gjs "$f"; done`
Expected: all `PASS`.

- [ ] **Step 6: Commit**

```bash
git add metadata.json CHANGELOG.md README.md spices
git commit -m "Release 1.1.0: Antigravity provider; docs and repackage"
```

---

## Self-Review

**1. Spec coverage:**

| Spec item | Task |
|---|---|
| `provider` setting (`claude`\|`antigravity`, default `claude`) | Task 3 (schema + binding) |
| `providers/antigravity.js` shells out, parses, normalizes | Task 1 |
| Injectable runner; provider unit-testable with a fake | Task 1 (`runUsage` dep) |
| `lib/agy.js` `Gio.Subprocess` runner, 30s timeout, binary resolution | Task 2 |
| `agy-path` setting | Task 3 |
| Normalize mapping: used% = `(1-remaining_fraction)*100`, `resetAt` from `reset_time`, group-short labels, `session`/`weekly` = most-constrained bucket, `perModel` = all buckets | Task 1 (`normalizeUsage` + tests) |
| No `plan`, no `spending` for Antigravity | Task 1 (result shape omits them) |
| Error codes `agy_not_found`/`command_error`/`timeout`/`unexpected_response`, graceful degrade to stale cache then "Unavailable" row | Task 1 (fetchUsage) + Task 2 (Error messages) |
| `_render` de-hard-coded from "claudeResult" | Task 3 Step 5 |
| Version 1.0.0 → 1.1.0, CHANGELOG, README, regenerate `spices/` | Task 4 |
| Test with captured `/usage` JSON fixture | Task 1 Step 1 |
| No `lib/agy.js` unit test (GJS-only) | Task 2 (note + manual smoke) |

No gaps.

**2. Placeholder scan:** No "TBD"/"handle edge cases"/"similar to"/"write tests for the above" — every code step contains full source; every test step contains full assertions.

**3. Type consistency:** `normalizeUsage(json) -> result`, `fetchUsage(deps) -> Promise<result>`, `runUsage({agyPath,timeoutMs}) -> Promise<string>`, `resolveAgy(agyPath) -> string|null` are used identically in Tasks 1-3. `deps` keys (`cachePath`, `now`, `force`, `cacheTtlMs`, `runUsage`, `readCacheFn`, `writeCacheFn`) match between Task 1's implementation, Task 1's tests, and Task 3's `_depsFor`. Result shape (`ok`, `stale`, `error`, `session`, `weekly`, `perModel`, `fetchedAt`) matches `lib/format.js` and `applet.js` `_renderProviderSection` consumers. Setting keys (`provider`, `agy-path`) match between `settings-schema.json` and `bindProperty` calls.
