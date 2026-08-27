function formatCountdown(resetAt, now) {
  if (!resetAt) return null;
  const ms = resetAt - now;
  if (ms <= 0) return null;
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h${minutes}m` : `${minutes}m`;
}

function formatPanelText(result, now) {
  if (!result || !result.ok || !result.session) {
    return '–';
  }
  const pct = Math.round(result.session.percent);
  const countdown = formatCountdown(result.session.resetAt, now);
  return countdown ? `${pct}% · ${countdown}` : `${pct}%`;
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
  if (worst >= 90) return 'critical';
  if (worst >= 75) return 'warning';
  return 'normal';
}

module.exports = { formatCountdown, formatPanelText, worstSeverity };
