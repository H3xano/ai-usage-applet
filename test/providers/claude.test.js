const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');
const { normalizeUsageResponse, fetchUsage } = require('./providers/claude');

async function main() {
  // normalizeUsageResponse
  let normalized = normalizeUsageResponse({
    five_hour: { utilization: 42, resets_at: '2026-08-26T23:00:00Z' },
    seven_day: { utilization: 18, resets_at: '2026-09-02T00:00:00Z' },
    seven_day_opus: { utilization: 5, resets_at: '2026-09-02T00:00:00Z' },
    spend: {
      used: { amount_minor: 1250, currency: 'USD', exponent: 2 },
      limit: { amount_minor: 5000, currency: 'USD', exponent: 2 },
      balance: { amount_minor: 2000, currency: 'USD', exponent: 2 },
    },
  });
  assertEqual(normalized.ok, true, 'normalized is ok');
  assertEqual(normalized.session.percent, 42, 'session percent mapped');
  assertEqual(normalized.weekly.percent, 18, 'weekly percent mapped');
  assertEqual(normalized.perModel[0].name, 'opus', 'per-model name derived from key');
  assertEqual(normalized.perModel[0].percent, 5, 'per-model percent mapped');
  assertEqual(normalized.spending.monthlySpend, 12.5, 'spending mapped from minor units');
  assertEqual(normalized.spending.monthlyCap, 50, 'spending cap mapped from minor units');
  assertEqual(normalized.spending.prepaidBalance, 20, 'spending balance mapped from minor units');
  assertEqual(normalized.spending.disabledReason, null, 'no disabled reason when absent');
  assertEqual(normalized.session.active, false, 'session not marked active without a matching limits[] entry');
  assertEqual(normalized.weekly.active, false, 'weekly not marked active without a matching limits[] entry');

  let withLimitsAndDisabled = normalizeUsageResponse({
    five_hour: { utilization: 10, resets_at: null },
    seven_day: { utilization: 60, resets_at: null },
    limits: [
      { group: 'session', is_active: false },
      { group: 'weekly', is_active: true },
    ],
    spend: {
      used: { amount_minor: 2000, exponent: 2 },
      disabled_reason: 'org_level_disabled_until',
    },
  });
  assertEqual(withLimitsAndDisabled.session.active, false, 'session active flag read from limits[]');
  assertEqual(withLimitsAndDisabled.weekly.active, true, 'weekly active flag read from limits[]');
  assertEqual(withLimitsAndDisabled.spending.disabledReason, 'org_level_disabled_until', 'spend disabled reason mapped');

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
    getValidCredentialsFn: async () => { calledCreds = true; return { credentials: { accessToken: 'x' }, error: null }; },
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
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
  });
  assertEqual(result.session.percent, 7, 'fetched and normalized');
  assertTrue(written !== null, 'cache written after successful fetch');
  assertEqual(written.session.percent, 7, 'written cache matches result');

  // fetchUsage: plan tier from credentials is threaded into the result and cached
  let writtenWithPlan = null;
  result = await fetchUsage({
    now: 1000,
    cacheTtlMs: 60000,
    credentialsPath: '/unused',
    lockPath: '/unused',
    httpClient: {
      get: async () => ({
        status: 200,
        body: JSON.stringify({ five_hour: { utilization: 3, resets_at: null } }),
      }),
    },
    readCacheFn: () => null,
    writeCacheFn: (path, data) => { writtenWithPlan = data; },
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x', subscriptionType: 'pro' }, error: null }),
  });
  assertEqual(result.plan, 'pro', 'plan tier threaded from credentials into the result');
  assertEqual(writtenWithPlan.plan, 'pro', 'plan tier persisted in the cache');

  // fetchUsage: network error falls back to stale cache
  result = await fetchUsage({
    now: 1000,
    cacheTtlMs: 60000,
    credentialsPath: '/unused',
    lockPath: '/unused',
    httpClient: { get: async () => { throw new Error('network down'); } },
    readCacheFn: () => ({ data: { ok: true, stale: false, session: { percent: 3 } }, stale: true }),
    writeCacheFn: () => {},
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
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
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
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
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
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
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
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
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
  });
  assertEqual(result.error, 'unexpected_response', 'fetchUsage surfaces unexpected_response');
  assertEqual(unexpectedWritten, false, 'unexpected_response is never cached');

  // extra_usage: alternate spend shape is normalized when "spend" is absent
  let euNormalized = normalizeUsageResponse({
    five_hour: { utilization: 1, resets_at: null },
    extra_usage: {
      is_enabled: false,
      monthly_limit: 2000,
      used_credits: 2033,
      decimal_places: 2,
      disabled_reason: 'org_level_disabled_until',
    },
  });
  assertEqual(euNormalized.spending.monthlySpend, 20.33, 'extra_usage credits scaled by decimal_places');
  assertEqual(euNormalized.spending.monthlyCap, 20, 'extra_usage monthly_limit scaled');
  assertEqual(euNormalized.spending.enabled, false, 'extra_usage enabled flag mapped');
  assertEqual(euNormalized.spending.disabledReason, 'org_level_disabled_until', 'extra_usage disabled reason mapped');

  // throttle: a recent API call blocks the next network call, stale cache is served
  let throttledHttp = false;
  result = await fetchUsage({
    now: 100000,
    cacheTtlMs: 60000,
    minApiIntervalMs: 60000,
    throttlePath: '/unused',
    credentialsPath: '/unused',
    lockPath: '/unused',
    httpClient: { get: async () => { throttledHttp = true; return { status: 200, body: '{}' }; } },
    readCacheFn: () => ({ data: { ok: true, session: { percent: 4 } }, writtenAt: 99000, stale: true }),
    writeCacheFn: () => {},
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
    readLastApiCallFn: () => 99000,
    isThrottledFn: (last, n, min) => n - last < min,
  });
  assertEqual(throttledHttp, false, 'throttle blocks the network call');
  assertEqual(result.session.percent, 4, 'stale cache served while throttled');
  assertEqual(result.stale, true, 'throttled cache result marked stale');
  assertEqual(result.fetchedAt, 99000, 'fetchedAt reflects cache write time');

  // throttle: records the call time on a real network fetch
  let recordedAt = null;
  result = await fetchUsage({
    now: 500000,
    cacheTtlMs: 60000,
    minApiIntervalMs: 60000,
    throttlePath: '/unused',
    credentialsPath: '/unused',
    lockPath: '/unused',
    httpClient: { get: async () => ({ status: 200, body: JSON.stringify({ five_hour: { utilization: 8, resets_at: null } }) }) },
    readCacheFn: () => null,
    writeCacheFn: () => {},
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
    readLastApiCallFn: () => null,
    writeLastApiCallFn: (p, n) => { recordedAt = n; },
    isThrottledFn: () => false,
  });
  assertEqual(recordedAt, 500000, 'API call time recorded before the fetch');
  assertEqual(result.fetchedAt, 500000, 'fresh fetch stamps fetchedAt with now');

  // throttle: force bypasses the guard
  let forcedThroughHttp = false;
  result = await fetchUsage({
    now: 100000,
    force: true,
    cacheTtlMs: 60000,
    minApiIntervalMs: 60000,
    throttlePath: '/unused',
    credentialsPath: '/unused',
    lockPath: '/unused',
    httpClient: { get: async () => { forcedThroughHttp = true; return { status: 200, body: JSON.stringify({ five_hour: { utilization: 2, resets_at: null } }) }; } },
    readCacheFn: () => ({ data: { ok: true, session: { percent: 1 } }, writtenAt: 99000, stale: false }),
    writeCacheFn: () => {},
    getValidCredentialsFn: async () => ({ credentials: { accessToken: 'x' }, error: null }),
    readLastApiCallFn: () => 99999,
    writeLastApiCallFn: () => {},
    isThrottledFn: () => true,
  });
  assertEqual(forcedThroughHttp, true, 'force bypasses the throttle guard');

  print('PASS');
}

main().catch((e) => {
  printerr(`FAIL: ${e}`);
  imports.system.exit(1);
});
