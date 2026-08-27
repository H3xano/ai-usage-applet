const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');

assertEqual(1 + 1, 2, 'basic equality');
assertTrue(true, 'basic truthy');

let threw = false;
try {
  assertEqual(1, 2, 'should fail');
} catch (e) {
  threw = true;
}
assertTrue(threw, 'assertEqual must throw on mismatch');

print('PASS');
