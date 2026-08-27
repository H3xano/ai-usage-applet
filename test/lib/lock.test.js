import GLib from 'gi://GLib';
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

print('PASS');
