const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual } = require('./test/_assert');
const { formatPanelText, formatCountdown, worstSeverity } = require('./lib/format');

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
  worstSeverity([{ ok: true, session: { percent: 50 }, weekly: { percent: 80 } }]),
  'warning',
  'worst gauge in weekly'
);
assertEqual(
  worstSeverity([{ ok: true, session: { percent: 95 } }]),
  'critical',
  'critical threshold'
);

print('PASS');
