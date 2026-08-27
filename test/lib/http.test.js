const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual } = require('./test/_assert');
const { detectSoupVersion } = require('./lib/http');

assertEqual(detectSoupVersion({ MAJOR_VERSION: 3 }), 3, 'soup3 module');
assertEqual(detectSoupVersion({ MAJOR_VERSION: 2 }), 2, 'explicit major version 2');
assertEqual(detectSoupVersion({}), 2, 'soup2 has no MAJOR_VERSION export');
assertEqual(detectSoupVersion(null), 2, 'missing module defaults to soup2');

print('PASS');
