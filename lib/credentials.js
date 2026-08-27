const Gio = imports.gi.Gio;
const { acquireLock, releaseLock } = require('./lib/lock');

const TOKEN_ENDPOINT = 'https://console.anthropic.com/v1/oauth/token';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

// The real ~/.claude/.credentials.json written by the Claude CLI is:
//   { "mcpOAuth": {...unrelated...}, "claudeAiOauth": { accessToken, refreshToken, expiresAt, ... } }
// readCredentials/writeCredentials operate on the FULL file object so any
// unrelated top-level sections (mcpOAuth, etc.) and OAuth fields we don't
// use (scopes, subscriptionType, refreshTokenExpiresAt, ...) round-trip
// untouched. Only getOAuthSection/needsRefresh/refreshCredentials work with
// the claudeAiOauth sub-object specifically.

function readCredentials(path) {
  const file = Gio.File.new_for_path(path);
  if (!file.query_exists(null)) return null;
  const [ok, bytes] = file.load_contents(null);
  if (!ok) return null;
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch (e) {
    return null;
  }
}

function writeCredentials(path, fullCredentials) {
  const file = Gio.File.new_for_path(path);
  file.replace_contents(
    JSON.stringify(fullCredentials),
    null,
    false,
    Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
    null
  );
  try {
    Gio.File.new_for_path(path).set_attribute_uint32(
      'unix::mode',
      0o600,
      Gio.FileQueryInfoFlags.NONE,
      null
    );
  } catch (e) {
    // best-effort: primary privacy mechanism is the PRIVATE create flag above
  }
}

function getOAuthSection(fullCredentials) {
  const oauth = fullCredentials && fullCredentials.claudeAiOauth;
  if (!oauth || typeof oauth.accessToken !== 'string' || !oauth.accessToken) return null;
  return oauth;
}

function needsRefresh(oauth, now) {
  if (!oauth || typeof oauth.expiresAt !== 'number') return true;
  return oauth.expiresAt - now < REFRESH_MARGIN_MS;
}

async function refreshCredentials(oauth, httpClient) {
  const res = await httpClient.post(
    TOKEN_ENDPOINT,
    { 'Content-Type': 'application/json' },
    JSON.stringify({ grant_type: 'refresh_token', refresh_token: oauth.refreshToken })
  );
  const body = JSON.parse(res.body);
  const statusOk = res.status >= 200 && res.status < 300;
  const tokenOk = typeof body.access_token === 'string' && body.access_token.length > 0;
  const expiryOk = typeof body.expires_in === 'number';
  if (!statusOk || !tokenOk || !expiryOk) {
    throw new Error(`refresh failed: status=${res.status}`);
  }
  return {
    ...oauth,
    accessToken: body.access_token,
    refreshToken: body.refresh_token || oauth.refreshToken,
    expiresAt: Date.now() + body.expires_in * 1000,
  };
}

async function getValidCredentials(path, lockPath, httpClient, now) {
  const fullCredentials = readCredentials(path);
  const oauth = getOAuthSection(fullCredentials);
  if (!oauth) return { credentials: null, error: 'not_connected' };
  if (!needsRefresh(oauth, now)) return { credentials: oauth, error: null };

  if (!acquireLock(lockPath)) {
    // another poll is already refreshing; use what's on disk
    return { credentials: oauth, error: null };
  }
  try {
    const refreshedOauth = await refreshCredentials(oauth, httpClient);
    writeCredentials(path, { ...fullCredentials, claudeAiOauth: refreshedOauth });
    return { credentials: refreshedOauth, error: null };
  } catch (e) {
    return { credentials: null, error: 'refresh_failed' };
  } finally {
    releaseLock(lockPath);
  }
}

module.exports = {
  readCredentials,
  writeCredentials,
  getOAuthSection,
  needsRefresh,
  refreshCredentials,
  getValidCredentials,
};
