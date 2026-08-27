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
