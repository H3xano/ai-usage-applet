// Minimal standalone re-implementation of the require()/module.exports loader
// Cinnamon's js/misc/fileUtils.js provides to real applets, so tests can load
// the same CommonJS-style source files outside a live Cinnamon session.
//
// Fidelity note: Cinnamon's real requireModule() resolves every require()
// path against a single fixed base directory captured once when the applet
// is first loaded (applet.js's own directory) -- NOT relative to whichever
// file called require(), and its path-cleanup only strips literal "./"
// occurrences (so "../x" is silently mangled, never resolves correctly).
// This shim mirrors that exact behavior on purpose: every require() call
// anywhere in the loaded module graph shares the same baseDir, and only
// root-relative paths (no "../") are supported -- matching what real
// Cinnamon applets must write.
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

function makeRequire(baseDir) {
  function req(relPath) {
    let p = relPath;
    if (p.substr(-3) !== '.js') p += '.js';
    if (p[0] === '.' || p[0] !== '/') {
      p = p.replace(/\.\//g, '');
      p = GLib.build_filenamev([baseDir, p]);
    }
    const file = Gio.File.new_for_path(p);
    const [ok, bytes] = file.load_contents(null);
    if (!ok) throw new Error(`_require_shim: cannot load ${p}`);
    const src = new TextDecoder('utf-8').decode(bytes);
    const module = { exports: {} };
    const exportsObj = module.exports;
    const fn = new Function('require', 'exports', 'module', `${src}\n//# sourceURL=${p}`);
    fn.call(exportsObj, req, exportsObj, module);
    return module.exports;
  }
  return req;
}
