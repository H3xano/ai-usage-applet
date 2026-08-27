const { readCache, writeCache } = require('./lib/cache');

const GROUP_SHORT_OVERRIDE = { 'Claude and GPT models': 'Claude/GPT' };

function groupShort(name) {
  const raw = String(name || '').trim();
  if (GROUP_SHORT_OVERRIDE[raw]) return GROUP_SHORT_OVERRIDE[raw];
  return raw.replace(/\s+models?$/i, '') || raw;
}

function windowLabel(win) {
  return win === '5h' ? '5-hour' : 'weekly';
}

function normalizeUsage(json) {
  const data = json && json.command && json.command.data;
  const groups = data && data.groups;
  if (!json || json.status !== 'SUCCESS' || !Array.isArray(groups) || groups.length === 0) {
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const buckets = [];
  for (const g of groups) {
    const short = groupShort(g && g.name);
    const list = (g && g.buckets) || [];
    for (const b of list) {
      if (!b || typeof b.remaining_fraction !== 'number') continue;
      const win = b.window === 'weekly' ? 'weekly' : b.window === '5h' ? '5h' : null;
      if (!win) continue;
      const percent = Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100)));
      buckets.push({
        name: `${short} · ${windowLabel(win)}`,
        window: win,
        percent,
        resetAt: b.reset_time ? Date.parse(b.reset_time) : null,
      });
    }
  }
  if (buckets.length === 0) {
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const worst = (win) => {
    const c = buckets.filter((b) => b.window === win);
    if (!c.length) return null;
    return c.reduce((a, b) => (b.percent > a.percent ? b : a));
  };

  const result = {
    ok: true,
    stale: false,
    perModel: buckets.map((b) => ({ name: b.name, percent: b.percent, resetAt: b.resetAt })),
  };
  const s = worst('5h');
  const w = worst('weekly');
  if (s) result.session = { percent: s.percent, resetAt: s.resetAt };
  if (w) result.weekly = { percent: w.percent, resetAt: w.resetAt };
  return result;
}

async function fetchUsage(deps) {
  const {
    cachePath,
    now,
    force = false,
    cacheTtlMs = 60000,
    runUsage,
    readCacheFn = readCache,
    writeCacheFn = writeCache,
  } = deps;

  const withFetchedAt = (data, fetchedAt) =>
    fetchedAt != null ? { ...data, fetchedAt } : data;

  let cached = null;
  try {
    cached = readCacheFn(cachePath, cacheTtlMs, now);
  } catch (e) {
    cached = null;
  }
  if (!force && cached && !cached.stale) {
    return withFetchedAt(cached.data, cached.writtenAt);
  }

  let stdout;
  try {
    stdout = await runUsage();
  } catch (e) {
    const error = (e && e.message) || 'command_error';
    if (cached) return withFetchedAt({ ...cached.data, stale: true, error }, cached.writtenAt);
    return { ok: false, stale: false, error };
  }

  let json;
  try {
    json = JSON.parse(stdout);
  } catch (e) {
    if (cached) {
      return withFetchedAt({ ...cached.data, stale: true, error: 'unexpected_response' }, cached.writtenAt);
    }
    return { ok: false, stale: false, error: 'unexpected_response' };
  }

  const result = normalizeUsage(json);
  if (!result.ok) {
    if (cached) {
      return withFetchedAt({ ...cached.data, stale: true, error: result.error }, cached.writtenAt);
    }
    return result;
  }

  try {
    writeCacheFn(cachePath, result, now);
  } catch (e) {
    // cache write failure is non-fatal; still return the fresh result
  }
  result.fetchedAt = now;
  return result;
}

const provider = { id: 'antigravity', label: 'Antigravity', fetchUsage };

module.exports = { normalizeUsage, fetchUsage, provider };
