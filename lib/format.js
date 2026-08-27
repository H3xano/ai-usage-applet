function formatCountdown(resetAt, now) {
  if (!resetAt) return null;
  const ms = resetAt - now;
  if (ms <= 0) return null;
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h${minutes}m` : `${minutes}m`;
}

function formatRelativeTime(then, now) {
  if (typeof then !== 'number') return null;
  const ms = now - then;
  if (ms < 0) return 'just now';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function titleCaseWord(s) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatPanelText(result, now) {
  if (!result || !result.ok || !result.session) {
    return '–';
  }
  const pct = Math.round(result.session.percent);
  const countdown = formatCountdown(result.session.resetAt, now);
  return countdown ? `${pct}% · ${countdown}` : `${pct}%`;
}

// A compact multi-line summary for the panel tooltip: the same numbers the
// popup shows, without needing a click.
function formatTooltip(result, now, label = 'Claude') {
  if (!result || !result.ok) {
    const reason = (result && result.error) || 'not_connected';
    return `${label} usage unavailable (${titleCaseWord(reason)})`;
  }
  const lines = [label];
  const gaugeLine = (name, gauge) => {
    if (!gauge) return;
    const pct = Math.round(gauge.percent);
    const countdown = formatCountdown(gauge.resetAt, now);
    lines.push(countdown ? `${name} ${pct}% · resets ${countdown}` : `${name} ${pct}%`);
  };
  gaugeLine('Session', result.session);
  gaugeLine('Weekly', result.weekly);
  (result.perModel || []).forEach((m) => gaugeLine(titleCaseWord(m.name), m));
  const updated = formatRelativeTime(result.fetchedAt, now);
  if (updated) lines.push(`Updated ${updated}`);
  if (result.stale) lines.push('(showing cached data)');
  return lines.join('\n');
}

function gaugesOf(result) {
  const gauges = [];
  if (result.session) gauges.push(result.session);
  if (result.weekly) gauges.push(result.weekly);
  if (result.perModel) gauges.push(...result.perModel);
  return gauges;
}

function worstSeverity(results) {
  let worst = 0;
  for (const r of results) {
    if (!r || !r.ok) continue;
    for (const gauge of gaugesOf(r)) {
      if (gauge.percent > worst) worst = gauge.percent;
    }
  }
  if (worst >= 80) return 'critical';
  if (worst >= 50) return 'warning';
  return 'normal';
}

module.exports = {
  formatCountdown,
  formatRelativeTime,
  formatPanelText,
  formatTooltip,
  worstSeverity,
};
