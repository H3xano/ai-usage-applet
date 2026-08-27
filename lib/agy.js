const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;

// Decide which `agy` binary to run: an explicit override, then $PATH, then
// the default npm-global install location under ~/.local/bin.
function resolveAgy(agyPath) {
  if (agyPath && String(agyPath).trim()) return String(agyPath).trim();
  const onPath = GLib.find_program_in_path('agy');
  if (onPath) return onPath;
  const fallback = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'agy']);
  if (GLib.file_test(fallback, GLib.FileTest.IS_EXECUTABLE)) return fallback;
  return null;
}

// Run `agy -p "/usage" --output-format json` and resolve with its stdout.
// force_exit() after timeoutMs so a hung agent process can't wedge the poll.
function runUsage(opts) {
  const { agyPath = '', timeoutMs = 30000 } = opts || {};
  return new Promise((resolve, reject) => {
    const bin = resolveAgy(agyPath);
    if (!bin) {
      reject(new Error('agy_not_found'));
      return;
    }

    let proc;
    try {
      proc = Gio.Subprocess.new(
        [bin, '-p', '/usage', '--output-format', 'json'],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
      );
    } catch (e) {
      reject(new Error('command_error'));
      return;
    }

    const timer = { id: 0, fired: false };
    timer.id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
      timer.fired = true;
      timer.id = 0;
      try { proc.force_exit(); } catch (e) { /* already gone */ }
      return GLib.SOURCE_REMOVE;
    });

    proc.communicate_utf8_async(null, null, (p, res) => {
      if (timer.id) {
        GLib.source_remove(timer.id);
        timer.id = 0;
      }
      if (timer.fired) {
        reject(new Error('timeout'));
        return;
      }
      let stdout;
      try {
        [, stdout] = p.communicate_utf8_finish(res);
      } catch (e) {
        reject(new Error('command_error'));
        return;
      }
      if (!p.get_successful()) {
        reject(new Error('command_error'));
        return;
      }
      resolve(stdout || '');
    });
  });
}

module.exports = { runUsage, resolveAgy };
