const Gio = imports.gi.Gio;

function readCache(path, ttlMs, now) {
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

  let parsed;
  try {
    parsed = JSON.parse(contents);
  } catch (e) {
    return null;
  }

  if (!parsed || typeof parsed.writtenAt !== 'number' || parsed.data === undefined) {
    return null;
  }

  return { data: parsed.data, writtenAt: parsed.writtenAt, stale: now - parsed.writtenAt > ttlMs };
}

function writeCache(path, data, now) {
  const file = Gio.File.new_for_path(path);
  const dir = file.get_parent();
  if (dir && !dir.query_exists(null)) {
    dir.make_directory_with_parents(null);
  }
  const payload = JSON.stringify({ writtenAt: now, data });
  file.replace_contents(
    payload,
    null,
    false,
    Gio.FileCreateFlags.REPLACE_DESTINATION,
    null
  );
}

module.exports = { readCache, writeCache };
