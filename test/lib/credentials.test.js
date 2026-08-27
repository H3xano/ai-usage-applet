const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');
const {
  needsRefresh,
  readCredentials,
  writeCredentials,
  getOAuthSection,
  refreshCredentials,
  getValidCredentials,
} = require('./lib/credentials');

async function main() {
  // needsRefresh operates on the claudeAiOauth sub-object directly
  assertEqual(needsRefresh(null, 0), true, 'no oauth section needs refresh');
  assertEqual(needsRefresh({ expiresAt: 10 * 60000 }, 0), false, 'far from expiry');
  assertEqual(needsRefresh({ expiresAt: 4 * 60000 }, 0), true, 'within 5 minute margin');

  // getOAuthSection extracts the nested claudeAiOauth object and preserves
  // unrelated top-level sections (e.g. mcpOAuth) untouched
  assertEqual(getOAuthSection(null), null, 'no full credentials object');
  assertEqual(getOAuthSection({}), null, 'missing claudeAiOauth section');
  assertEqual(
    getOAuthSection({ claudeAiOauth: { accessToken: 'a' } }),
    { accessToken: 'a' },
    'extracts claudeAiOauth section'
  );

  // read/write round trip on the FULL file object, preserving unrelated sections
  const credPath = GLib.build_filenamev([
    GLib.get_tmp_dir(),
    `ai-usage-applet-creds-test-${GLib.random_int()}.json`,
  ]);
  assertEqual(readCredentials(credPath), null, 'missing file returns null');
  const fullFixture = {
    mcpOAuth: { 'plugin:github:github|unrelated': { some: 'thing' } },
    claudeAiOauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 123 },
  };
  writeCredentials(credPath, fullFixture);
  assertEqual(readCredentials(credPath), fullFixture, 'full file round trips, including mcpOAuth');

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

  // refreshCredentials with a fake http client, given just the oauth sub-object
  const fakeHttp = {
    post: async () => ({
      status: 200,
      body: JSON.stringify({ access_token: 'new-a', refresh_token: 'new-r', expires_in: 3600 }),
    }),
  };
  const refreshed = await refreshCredentials(
    { accessToken: 'old-a', refreshToken: 'old-r', expiresAt: 0 },
    fakeHttp
  );
  assertEqual(refreshed.accessToken, 'new-a', 'access token updated');
  assertEqual(refreshed.refreshToken, 'new-r', 'refresh token updated');
  assertTrue(refreshed.expiresAt > Date.now(), 'expiresAt pushed into the future');

  // getValidCredentials: not connected (no claudeAiOauth section at all)
  const lockPath = GLib.build_filenamev([
    GLib.get_tmp_dir(),
    `ai-usage-applet-lock-test-${GLib.random_int()}.lock`,
  ]);
  const missingPath = credPath + '.missing';
  let result = await getValidCredentials(missingPath, lockPath, fakeHttp, 0);
  assertEqual(result, { credentials: null, error: 'not_connected' }, 'not connected');

  // getValidCredentials: fresh credentials, httpClient must not be called
  writeCredentials(credPath, {
    mcpOAuth: fullFixture.mcpOAuth,
    claudeAiOauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 10 * 60000 },
  });
  const explodingHttp = { post: async () => { throw new Error('should not be called'); } };
  result = await getValidCredentials(credPath, lockPath, explodingHttp, 0);
  assertEqual(result.error, null, 'no error when fresh');
  assertEqual(result.credentials.accessToken, 'a', 'unchanged when fresh');

  // getValidCredentials: expired, refreshed and persisted -- and mcpOAuth survives the write
  writeCredentials(credPath, {
    mcpOAuth: fullFixture.mcpOAuth,
    claudeAiOauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 0 },
  });
  result = await getValidCredentials(credPath, lockPath, fakeHttp, 0);
  assertEqual(result.error, null, 'refreshed without error');
  assertEqual(result.credentials.accessToken, 'new-a', 'refreshed token returned');
  const afterRefresh = readCredentials(credPath);
  assertEqual(afterRefresh.claudeAiOauth.accessToken, 'new-a', 'refreshed token persisted');
  assertEqual(afterRefresh.mcpOAuth, fullFixture.mcpOAuth, 'unrelated mcpOAuth section survives the refresh write');

  // C2: writeCredentials sets file mode to 0600
  const modePath = GLib.build_filenamev([
    GLib.get_tmp_dir(),
    `ai-usage-applet-creds-mode-test-${GLib.random_int()}.json`,
  ]);
  writeCredentials(modePath, { claudeAiOauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 123 } });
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
    await refreshCredentials({ accessToken: 'a', refreshToken: 'r', expiresAt: 0 }, errorHttp);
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
  const originalCreds = {
    mcpOAuth: fullFixture.mcpOAuth,
    claudeAiOauth: { accessToken: 'orig-a', refreshToken: 'orig-r', expiresAt: 0 },
  };
  writeCredentials(protectedPath, originalCreds);
  const beforeContents = readCredentials(protectedPath);
  result = await getValidCredentials(protectedPath, lockPath, errorHttp, 0);
  assertEqual(result, { credentials: null, error: 'refresh_failed' }, 'failed refresh reports refresh_failed');
  assertEqual(readCredentials(protectedPath), beforeContents, 'credentials file on disk unchanged after failed refresh');

  print('PASS');
}

main().catch((e) => {
  printerr(`FAIL: ${e}`);
  imports.system.exit(1);
});
