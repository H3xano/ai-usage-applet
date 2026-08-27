const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual, assertTrue } = require('./test/_assert');
const { readLastApiCall, writeLastApiCall, isThrottled } = require('./lib/throttle');

const path = GLib.build_filenamev([
  GLib.get_tmp_dir(),
  `ai-usage-applet-throttle-test-${GLib.random_int()}.json`,
]);

// Missing file: no record, never throttled.
assertEqual(readLastApiCall(path), null, 'missing file returns null');
assertEqual(isThrottled(null, 1000, 60000), false, 'no prior call is never throttled');

// Round-trips a timestamp.
writeLastApiCall(path, 5000);
assertEqual(readLastApiCall(path), 5000, 'timestamp round-trips');

// Within the min interval -> throttled; at/after the boundary -> not.
assertEqual(isThrottled(5000, 5000 + 59999, 60000), true, 'within interval is throttled');
assertEqual(isThrottled(5000, 5000 + 60000, 60000), false, 'at boundary is not throttled');
assertEqual(isThrottled(5000, 5000 + 90000, 60000), false, 'past interval is not throttled');

// A clock that jumped backwards must not wedge the applet forever.
assertEqual(isThrottled(5000, 1000, 60000), false, 'backwards clock is not throttled');

// Corrupt file is treated as absent.
Gio_replace(path, 'not json');
assertEqual(readLastApiCall(path), null, 'corrupt file returns null');

function Gio_replace(p, text) {
  imports.gi.Gio.File.new_for_path(p).replace_contents(
    text, null, false, imports.gi.Gio.FileCreateFlags.REPLACE_DESTINATION, null
  );
}

print('PASS');
