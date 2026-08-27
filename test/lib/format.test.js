const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual } = require('./test/_assert');
const {
  formatPanelText,
  formatCountdown,
  formatRelativeTime,
  formatTooltip,
  worstSeverity,
} = require('./lib/format');

assertEqual(formatCountdown(null, 0), null, 'no resetAt');
assertEqual(formatCountdown(0, 1000), null, 'already past');
assertEqual(formatCountdown(90 * 60000, 0), '1h30m', 'over an hour');
assertEqual(formatCountdown(5 * 60000, 0), '5m', 'under an hour');

assertEqual(formatPanelText(null, 0), '–', 'no result');
assertEqual(formatPanelText({ ok: false }, 0), '–', 'not ok');
assertEqual(
  formatPanelText({ ok: true, session: { percent: 42.4, resetAt: 90 * 60000 } }, 0),
  '42% · 1h30m',
  'session with countdown'
);
assertEqual(
  formatPanelText({ ok: true, session: { percent: 5, resetAt: null } }, 0),
  '5%',
  'session without countdown'
);

assertEqual(worstSeverity([]), 'normal', 'empty');
assertEqual(worstSeverity([{ ok: false }]), 'normal', 'not ok ignored');
assertEqual(
  worstSeverity([{ ok: true, session: { percent: 30 }, weekly: { percent: 55 } }]),
  'warning',
  'warning at 50%+'
);
assertEqual(
  worstSeverity([{ ok: true, session: { percent: 82 } }]),
  'critical',
  'critical at 80%+'
);
assertEqual(
  worstSeverity([{ ok: true, session: { percent: 40 } }]),
  'normal',
  'normal below 50%'
);

assertEqual(formatRelativeTime(null, 1000), null, 'no timestamp');
assertEqual(formatRelativeTime(1000, 1000), 'just now', 'same instant');
assertEqual(formatRelativeTime(0, 3 * 60000), '3m ago', 'minutes');
assertEqual(formatRelativeTime(0, 2 * 3600000), '2h ago', 'hours');
assertEqual(formatRelativeTime(0, 25 * 3600000), '1d ago', 'days');

assertEqual(
  formatTooltip({ ok: false, error: 'not_connected' }, 0),
  'Claude usage unavailable (Not Connected)',
  'tooltip when unavailable'
);
assertEqual(
  formatTooltip(
    {
      ok: true,
      session: { percent: 82, resetAt: 90 * 60000 },
      weekly: { percent: 77, resetAt: null },
      fetchedAt: 0,
    },
    3 * 60000
  ),
  'Claude\nSession 82% · resets 1h27m\nWeekly 77%\nUpdated 3m ago',
  'tooltip summary'
);

print('PASS');
