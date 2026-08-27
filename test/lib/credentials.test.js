import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { assertEqual, assertTrue } from '../_assert.js';
import {
  needsRefresh,
  readCredentials,
  writeCredentials,
  refreshCredentials,
  getValidCredentials,
} from '../../lib/credentials.js';

// needsRefresh
assertEqual(needsRefresh(null, 0), true, 'no credentials needs refresh');
assertEqual(needsRefresh({ expires_at: 10 * 60000 }, 0), false, 'far from expiry');
assertEqual(needsRefresh({ expires_at: 4 * 60000 }, 0), true, 'within 5 minute margin');

// read/write round trip
const credPath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-creds-test-${GLib.random_int()}.json`,
]);
assertEqual(readCredentials(credPath), null, 'missing file returns null');
writeCredentials(credPath, { access_token: 'a', refresh_token: 'r', expires_at: 123 });
assertEqual(
  readCredentials(credPath),
  { access_token: 'a', refresh_token: 'r', expires_at: 123 },
  'round trips'
);

// corrupted/non-JSON file returns null instead of throwing
const corruptPath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-creds-corrupt-test-${GLib.random_int()}.json`,
]);
Gio.File.new_for_path(corruptPath).replace_contents(
  'not json',
  null,
  false,
  Gio.FileCreateFlags.REPLACE_DESTINATION,
  null
);
assertEqual(readCredentials(corruptPath), null, 'corrupted file returns null instead of throwing');

// refreshCredentials with a fake http client
const fakeHttp = {
  post: async () => ({
    status: 200,
    body: JSON.stringify({ access_token: 'new-a', refresh_token: 'new-r', expires_in: 3600 }),
  }),
};
const refreshed = await refreshCredentials(
  { access_token: 'old-a', refresh_token: 'old-r', expires_at: 0 },
  fakeHttp
);
assertEqual(refreshed.access_token, 'new-a', 'access token updated');
assertEqual(refreshed.refresh_token, 'new-r', 'refresh token updated');
assertTrue(refreshed.expires_at > Date.now(), 'expires_at pushed into the future');

// getValidCredentials: not connected
const lockPath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-lock-test-${GLib.random_int()}.lock`,
]);
const missingPath = credPath + '.missing';
let result = await getValidCredentials(missingPath, lockPath, fakeHttp, 0);
assertEqual(result, { credentials: null, error: 'not_connected' }, 'not connected');

// getValidCredentials: fresh credentials, httpClient must not be called
writeCredentials(credPath, { access_token: 'a', refresh_token: 'r', expires_at: 10 * 60000 });
const explodingHttp = { post: async () => { throw new Error('should not be called'); } };
result = await getValidCredentials(credPath, lockPath, explodingHttp, 0);
assertEqual(result.error, null, 'no error when fresh');
assertEqual(result.credentials.access_token, 'a', 'unchanged when fresh');

// getValidCredentials: expired, refreshed and persisted
writeCredentials(credPath, { access_token: 'a', refresh_token: 'r', expires_at: 0 });
result = await getValidCredentials(credPath, lockPath, fakeHttp, 0);
assertEqual(result.error, null, 'refreshed without error');
assertEqual(result.credentials.access_token, 'new-a', 'refreshed token returned');
assertEqual(readCredentials(credPath).access_token, 'new-a', 'refreshed token persisted');

// C2: writeCredentials sets file mode to 0600
const modePath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-creds-mode-test-${GLib.random_int()}.json`,
]);
writeCredentials(modePath, { access_token: 'a', refresh_token: 'r', expires_at: 123 });
const mode = Gio.File.new_for_path(modePath)
  .query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
  .get_attribute_uint32('unix::mode');
assertEqual(mode & 0o777, 0o600, 'credentials file written with 0600 permissions');

// C1: refreshCredentials rejects a malformed/error response instead of producing NaN credentials
const errorHttp = {
  post: async () => ({ status: 400, body: JSON.stringify({ error: 'invalid_grant' }) }),
};
let threw = false;
try {
  await refreshCredentials({ access_token: 'a', refresh_token: 'r', expires_at: 0 }, errorHttp);
} catch (e) {
  threw = true;
}
assertTrue(threw, 'refreshCredentials throws on a malformed/error refresh response');

// C1: getValidCredentials on a failed refresh returns refresh_failed and does NOT
// corrupt the credentials file on disk.
const protectedPath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-creds-protected-test-${GLib.random_int()}.json`,
]);
const originalCreds = { access_token: 'orig-a', refresh_token: 'orig-r', expires_at: 0 };
writeCredentials(protectedPath, originalCreds);
const beforeContents = readCredentials(protectedPath);
result = await getValidCredentials(protectedPath, lockPath, errorHttp, 0);
assertEqual(result, { credentials: null, error: 'refresh_failed' }, 'failed refresh reports refresh_failed');
assertEqual(readCredentials(protectedPath), beforeContents, 'credentials file on disk unchanged after failed refresh');

print('PASS');
