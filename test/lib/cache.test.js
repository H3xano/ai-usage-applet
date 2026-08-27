const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');
const { readCache, writeCache } = require('./lib/cache');

const path = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-cache-test-${GLib.random_int()}.json`,
]);

assertEqual(readCache(path, 60000, 0), null, 'missing file returns null');

writeCache(path, { foo: 'bar' }, 1000);
let result = readCache(path, 60000, 1000);
assertTrue(result !== null, 'cache found after write');
assertEqual(result.data, { foo: 'bar' }, 'data round-trips');
assertEqual(result.stale, false, 'fresh within TTL');
assertEqual(result.writtenAt, 1000, 'writtenAt is exposed');

result = readCache(path, 60000, 1000 + 61000);
assertEqual(result.stale, true, 'stale past TTL');

// C3: schema-mismatched (but validly-parsed) JSON is treated as absent, not permanently fresh
const badSchemaPath = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-cache-badschema-test-${GLib.random_int()}.json`,
]);
Gio.File.new_for_path(badSchemaPath).replace_contents(
  JSON.stringify({ foo: 1 }),
  null,
  false,
  Gio.FileCreateFlags.REPLACE_DESTINATION,
  null
);
assertEqual(readCache(badSchemaPath, 60000, 1000), null, 'schema-mismatched cache file returns null');

print('PASS');
