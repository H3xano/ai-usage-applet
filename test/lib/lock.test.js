import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { assertEqual } from '../_assert.js';
import { acquireLock, releaseLock } from '../../lib/lock.js';

const path = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-lock-test-${GLib.random_int()}.lock`,
]);

assertEqual(acquireLock(path), true, 'first acquire succeeds');
assertEqual(acquireLock(path), false, 'second acquire fails while held');
releaseLock(path);
assertEqual(acquireLock(path), true, 'acquire succeeds again after release');
releaseLock(path);

// I8: a stale lock (older than the staleness threshold) is treated as abandoned
const stalePath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-lock-stale-test-${GLib.random_int()}.lock`,
]);
assertEqual(acquireLock(stalePath), true, 'stale-test: initial acquire succeeds');
const oldTimestampSeconds = Math.floor(Date.now() / 1000) - 120; // 2 minutes in the past
Gio.File.new_for_path(stalePath).set_attribute_uint64(
  'time::modified',
  oldTimestampSeconds,
  Gio.FileQueryInfoFlags.NONE,
  null
);
assertEqual(
  acquireLock(stalePath),
  true,
  'acquire succeeds against a stale lock left behind by a crashed process'
);
releaseLock(stalePath);

print('PASS');
