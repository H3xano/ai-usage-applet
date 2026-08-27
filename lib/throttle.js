const Gio = imports.gi.Gio;

// Anthropic's usage endpoint rate-limits aggressive polling and returns HTTP
// 429 when hit too often. The poll timer alone isn't enough protection: the
// applet fires a poll from its constructor on every Cinnamon restart / applet
// re-enable, and the 60s cache TTL can lapse while those restarts pile up.
// Persisting the last real API-call time to disk lets fetchUsage() enforce a
// minimum spacing between network calls that survives restarts.

function readLastApiCall(path) {
  const file = Gio.File.new_for_path(path);
  if (!file.query_exists(null)) return null;
  let contents;
  try {
    const [ok, bytes] = file.load_contents(null);
    if (!ok) return null;
    contents = new TextDecoder('utf-8').decode(bytes);
  } catch (e) {
    return null;
  }
  try {
    const parsed = JSON.parse(contents);
    return typeof parsed.lastApiCallAt === 'number' ? parsed.lastApiCallAt : null;
  } catch (e) {
    return null;
  }
}

function writeLastApiCall(path, now) {
  const file = Gio.File.new_for_path(path);
  const dir = file.get_parent();
  if (dir && !dir.query_exists(null)) {
    dir.make_directory_with_parents(null);
  }
  file.replace_contents(
    JSON.stringify({ lastApiCallAt: now }),
    null,
    false,
    Gio.FileCreateFlags.REPLACE_DESTINATION,
    null
  );
}

function isThrottled(lastApiCallAt, now, minIntervalMs) {
  if (typeof lastApiCallAt !== 'number') return false;
  const elapsed = now - lastApiCallAt;
  // elapsed < 0 means the clock moved backwards since the last call; don't
  // wedge the applet until the wall clock catches up.
  if (elapsed < 0) return false;
  return elapsed < minIntervalMs;
}

module.exports = { readLastApiCall, writeLastApiCall, isThrottled };
