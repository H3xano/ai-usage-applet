import Gio from 'gi://Gio';

export function acquireLock(path) {
  const file = Gio.File.new_for_path(path);
  try {
    const stream = file.create(Gio.FileCreateFlags.NONE, null);
    stream.close(null);
    return true;
  } catch (e) {
    return false;
  }
}

export function releaseLock(path) {
  const file = Gio.File.new_for_path(path);
  try {
    file.delete(null);
  } catch (e) {
    // already gone, nothing to do
  }
}
