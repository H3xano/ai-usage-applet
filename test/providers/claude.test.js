import { assertEqual, assertTrue } from '../_assert.js';
import { normalizeUsageResponse, fetchUsage } from '../../providers/claude.js';

// normalizeUsageResponse
let normalized = normalizeUsageResponse({
  five_hour: { utilization: 42, resets_at: '2026-08-26T23:00:00Z' },
  seven_day: { utilization: 18, resets_at: '2026-09-02T00:00:00Z' },
  seven_day_opus: { utilization: 5, resets_at: '2026-09-02T00:00:00Z' },
  extra_usage: { monthly_spend_usd: 12.5, prepaid_balance_usd: 20, monthly_cap_usd: 50 },
});
assertEqual(normalized.ok, true, 'normalized is ok');
assertEqual(normalized.session.percent, 42, 'session percent mapped');
assertEqual(normalized.weekly.percent, 18, 'weekly percent mapped');
assertEqual(normalized.perModel[0].name, 'opus', 'per-model name derived from key');
assertEqual(normalized.perModel[0].percent, 5, 'per-model percent mapped');
assertEqual(normalized.spending.monthlySpend, 12.5, 'spending mapped');

let minimal = normalizeUsageResponse({});
assertEqual(minimal.session, undefined, 'missing session omitted, not crashed');
assertEqual(minimal.perModel, undefined, 'missing per-model omitted');

let nullModel = normalizeUsageResponse({ seven_day_opus: null });
assertEqual(nullModel.ok, true, 'null-valued per-model field does not throw');
assertEqual(nullModel.perModel, undefined, 'null-valued per-model field omitted');

// fetchUsage: cache hit skips network entirely
let calledHttp = false;
let calledCreds = false;
let result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: { get: async () => { calledHttp = true; return { status: 200, body: '{}' }; } },
  readCacheFn: () => ({ data: { ok: true, stale: false, session: { percent: 1 } }, stale: false }),
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => { calledCreds = true; return { credentials: { access_token: 'x' }, error: null }; },
});
assertEqual(result.session.percent, 1, 'cache hit returned verbatim');
assertEqual(calledHttp, false, 'http not called on fresh cache hit');
assertEqual(calledCreds, false, 'credentials not fetched on fresh cache hit');

// fetchUsage: not connected
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: { get: async () => { throw new Error('should not be called'); } },
  readCacheFn: () => null,
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => ({ credentials: null, error: 'not_connected' }),
});
assertEqual(result, { ok: false, stale: false, error: 'not_connected' }, 'not connected result');

// fetchUsage: successful fetch writes cache
let written = null;
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: {
    get: async () => ({
      status: 200,
      body: JSON.stringify({ five_hour: { utilization: 7, resets_at: null } }),
    }),
  },
  readCacheFn: () => null,
  writeCacheFn: (path, data) => { written = data; },
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(result.session.percent, 7, 'fetched and normalized');
assertTrue(written !== null, 'cache written after successful fetch');
assertEqual(written.session.percent, 7, 'written cache matches result');

// fetchUsage: network error falls back to stale cache
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: { get: async () => { throw new Error('network down'); } },
  readCacheFn: () => ({ data: { ok: true, stale: false, session: { percent: 3 } }, stale: true }),
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(result.session.percent, 3, 'stale cache data returned');
assertEqual(result.stale, true, 'marked stale');
assertEqual(result.error, 'network_error', 'network error recorded');

// fetchUsage: non-2xx HTTP status treated as failure, falls back to stale cache
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: { get: async () => ({ status: 500, body: '{}' }) },
  readCacheFn: () => ({ data: { ok: true, stale: false, session: { percent: 9 } }, stale: true }),
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(result.session.percent, 9, 'stale cache data returned on HTTP failure status');
assertEqual(result.stale, true, 'marked stale on HTTP failure status');
assertEqual(result.error, 'network_error', 'HTTP failure status recorded as network_error');

// fetchUsage: non-2xx HTTP status with no cache returns failure result, not a false success
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: { get: async () => ({ status: 401, body: '{}' }) },
  readCacheFn: () => null,
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(result, { ok: false, stale: false, error: 'network_error' }, 'HTTP failure status with no cache yields failure result');

// I5: force bypasses a fresh cache hit and goes to the network
let forceCalledHttp = false;
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  force: true,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: {
    get: async () => {
      forceCalledHttp = true;
      return { status: 200, body: JSON.stringify({ five_hour: { utilization: 55, resets_at: null } }) };
    },
  },
  readCacheFn: () => ({ data: { ok: true, stale: false, session: { percent: 1 } }, stale: false }),
  writeCacheFn: () => {},
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(forceCalledHttp, true, 'force bypasses fresh cache hit and calls http');
assertEqual(result.session.percent, 55, 'force fetch result used instead of cached value');

// I9: unrecognized response shape produces a diagnosable error, not a silent 0% state
let unexpected = normalizeUsageResponse({ some_unrelated_field: 123 });
assertEqual(
  unexpected,
  { ok: false, stale: false, error: 'unexpected_response' },
  'unrecognized response shape reported as unexpected_response'
);

let unexpectedWritten = false;
result = await fetchUsage({
  now: 1000,
  cacheTtlMs: 60000,
  credentialsPath: '/unused',
  lockPath: '/unused',
  httpClient: {
    get: async () => ({ status: 200, body: JSON.stringify({ some_unrelated_field: 123 }) }),
  },
  readCacheFn: () => null,
  writeCacheFn: () => { unexpectedWritten = true; },
  getValidCredentialsFn: async () => ({ credentials: { access_token: 'x' }, error: null }),
});
assertEqual(result.error, 'unexpected_response', 'fetchUsage surfaces unexpected_response');
assertEqual(unexpectedWritten, false, 'unexpected_response is never cached');

print('PASS');
