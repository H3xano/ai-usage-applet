const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.build_filenamev([GLib.get_current_dir(), 'test']));
const { makeRequire } = imports._require_shim;
const require = makeRequire(GLib.get_current_dir());

const { assertEqual } = require('./test/_assert');
const { colorForPercent } = require('./lib/theme');

assertEqual(colorForPercent(0), '#43a047', 'green at 0%');
assertEqual(colorForPercent(50), '#f9c74f', 'yellow at 50%');
assertEqual(colorForPercent(75), '#f3722c', 'orange at 75%');
assertEqual(colorForPercent(90), '#e63946', 'red at 90%');
assertEqual(colorForPercent(100), '#e63946', 'clamped to red past 90%');
assertEqual(colorForPercent(25), '#9eb44b', 'interpolated midpoint green->yellow');

print('PASS');
