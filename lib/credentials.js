import Gio from 'gi://Gio';
import { acquireLock, releaseLock } from './lock.js';

const TOKEN_ENDPOINT = 'https://console.anthropic.com/v1/oauth/token';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export function readCredentials(path) {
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

export function writeCredentials(path, credentials) {
  const file = Gio.File.new_for_path(path);
  file.replace_contents(
    JSON.stringify(credentials),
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

export function needsRefresh(credentials, now) {
  if (!credentials || !credentials.expires_at) return true;
  return credentials.expires_at - now < REFRESH_MARGIN_MS;
}

export async function refreshCredentials(credentials, httpClient) {
  const res = await httpClient.post(
    TOKEN_ENDPOINT,
    { 'Content-Type': 'application/json' },
    JSON.stringify({ grant_type: 'refresh_token', refresh_token: credentials.refresh_token })
  );
  const body = JSON.parse(res.body);
  const statusOk = res.status >= 200 && res.status < 300;
  const tokenOk = typeof body.access_token === 'string' && body.access_token.length > 0;
  const expiryOk = typeof body.expires_in === 'number';
  if (!statusOk || !tokenOk || !expiryOk) {
    throw new Error(`refresh failed: status=${res.status}`);
  }
  return {
    ...credentials,
    access_token: body.access_token,
    refresh_token: body.refresh_token || credentials.refresh_token,
    expires_at: Date.now() + body.expires_in * 1000,
  };
}

export async function getValidCredentials(path, lockPath, httpClient, now) {
  const credentials = readCredentials(path);
  if (!credentials) return { credentials: null, error: 'not_connected' };
  if (!needsRefresh(credentials, now)) return { credentials, error: null };

  if (!acquireLock(lockPath)) {
    // another poll is already refreshing; use what's on disk
    return { credentials, error: null };
  }
  try {
    const refreshed = await refreshCredentials(credentials, httpClient);
    writeCredentials(path, refreshed);
    return { credentials: refreshed, error: null };
  } catch (e) {
    return { credentials: null, error: 'refresh_failed' };
  } finally {
    releaseLock(lockPath);
  }
}
