const Gio = imports.gi.Gio;

const STALE_LOCK_MS = 60 * 1000;

function acquireLock(path) {
  const file = Gio.File.new_for_path(path);

  try {
    if (file.query_exists(null)) {
      const info = file.query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null);
      const modifiedUsec = info.get_attribute_uint64('time::modified-usec') || 0;
      const modifiedMs = info.get_attribute_uint64('time::modified') * 1000 + modifiedUsec / 1000;
      if (Date.now() - modifiedMs > STALE_LOCK_MS) {
        try {
          file.delete(null);
        } catch (e) {
          // someone else may have already cleared it; fall through to the normal attempt
        }
      }
    }
  } catch (e) {
    // if staleness detection fails for any reason, fall back to the normal exclusive-create attempt
  }

  try {
    const stream = file.create(Gio.FileCreateFlags.NONE, null);
    stream.close(null);
    return true;
  } catch (e) {
    return false;
  }
}

function releaseLock(path) {
  const file = Gio.File.new_for_path(path);
  try {
    file.delete(null);
  } catch (e) {
    // already gone, nothing to do
  }
}

module.exports = { acquireLock, releaseLock };
