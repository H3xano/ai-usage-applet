const { readCache, writeCache } = require('./lib/cache');
const { getValidCredentials } = require('./lib/credentials');

const USAGE_ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';

function parseIso(s) {
  return s ? Date.parse(s) : null;
}

function activeFlagsByGroup(json) {
  const byGroup = {};
  if (Array.isArray(json.limits)) {
    for (const l of json.limits) {
      if (l && l.group) byGroup[l.group] = Boolean(l.is_active);
    }
  }
  return byGroup;
}

function normalizeUsageResponse(json) {
  const result = { ok: true, stale: false };
  const active = activeFlagsByGroup(json);

  if (json.five_hour) {
    result.session = {
      percent: json.five_hour.utilization,
      resetAt: parseIso(json.five_hour.resets_at),
      active: Boolean(active.session),
    };
  }
  if (json.seven_day) {
    result.weekly = {
      percent: json.seven_day.utilization,
      resetAt: parseIso(json.seven_day.resets_at),
      active: Boolean(active.weekly),
    };
  }

  const perModel = [];
  for (const [key, value] of Object.entries(json)) {
    if (key.startsWith('seven_day_') && key !== 'seven_day' && value && typeof value === 'object') {
      perModel.push({
        name: key.slice('seven_day_'.length),
        percent: value.utilization,
        resetAt: parseIso(value.resets_at),
      });
    }
  }
  if (perModel.length) result.perModel = perModel;

  // The real endpoint reports spend via a top-level "spend" object with
  // amounts in minor currency units (e.g. cents), not the "extra_usage.
  // monthly_spend_usd"-shaped fields originally assumed from a third-party
  // tool's description.
  if (json.spend && json.spend.used) {
    const toAmount = (m) =>
      m && typeof m.amount_minor === 'number' ? m.amount_minor / Math.pow(10, m.exponent ?? 2) : null;
    result.spending = {
      monthlySpend: toAmount(json.spend.used),
      monthlyCap: toAmount(json.spend.limit),
      prepaidBalance: toAmount(json.spend.balance),
      disabledReason: json.spend.disabled_reason || null,
    };
  }

  const hasRecognizedField =
    Boolean(json.five_hour) ||
    Boolean(json.seven_day) ||
    Boolean(json.spend) ||
    Object.keys(json).some((key) => key.startsWith('seven_day_') && key !== 'seven_day');
  if (!hasRecognizedField) {
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  return result;
}

async function fetchUsage(deps) {
  const {
    credentialsPath,
    lockPath,
    cachePath,
    httpClient,
    now,
    cacheTtlMs = 60000,
    force = false,
    readCacheFn = readCache,
    writeCacheFn = writeCache,
    getValidCredentialsFn = getValidCredentials,
  } = deps;

  try {
    const cached = readCacheFn(cachePath, cacheTtlMs, now);
    if (!force && cached && !cached.stale) {
      return cached.data;
    }

    const { credentials, error } = await getValidCredentialsFn(credentialsPath, lockPath, httpClient, now);
    if (!credentials) {
      if (cached) return { ...cached.data, stale: true, error };
      return { ok: false, stale: false, error };
    }

    try {
      const res = await httpClient.get(USAGE_ENDPOINT, { Authorization: `Bearer ${credentials.accessToken}` });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`usage request failed: ${res.status}`);
      }
      const json = JSON.parse(res.body);
      const result = normalizeUsageResponse(json);
      if (result.ok) {
        if (credentials.subscriptionType) result.plan = credentials.subscriptionType;
        writeCacheFn(cachePath, result, now);
      }
      return result;
    } catch (e) {
      if (cached) return { ...cached.data, stale: true, error: 'network_error' };
      return { ok: false, stale: false, error: 'network_error' };
    }
  } catch (e) {
    return { ok: false, stale: false, error: 'network_error' };
  }
}

const provider = { id: 'claude', label: 'Claude', fetchUsage };

module.exports = { normalizeUsageResponse, fetchUsage, provider };
