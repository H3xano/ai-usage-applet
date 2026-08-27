#!/usr/bin/env bash
# Assemble the Cinnamon Spices submission tree under spices/<UUID>/ in the
# layout https://github.com/linuxmint/cinnamon-spices-applets expects:
#
#   spices/<UUID>/
#     info.json
#     icon.svg
#     screenshot.png        <- added by hand, see SCREENSHOT.md
#     files/<UUID>/          <- the applet itself
#       metadata.json applet.js settings-schema.json lib/ providers/ icons/
#     po/                    <- empty for now (translations planned for 1.1)
set -euo pipefail
cd "$(dirname "$0")"

UUID="ai-usage@h3xano"
OUT="spices/$UUID"
FILES="$OUT/files/$UUID"

rm -rf "$OUT/files"
mkdir -p "$FILES" "$OUT/po"

cp -r metadata.json applet.js settings-schema.json lib providers icons LICENSE "$FILES/"
cp CHANGELOG.md "$FILES/"
cp icons/ai-usage.svg "$OUT/icon.svg"

cat > "$OUT/info.json" <<'JSON'
{
  "author": "h3xano"
}
JSON

echo "Assembled $OUT"
echo "Remaining by hand: $OUT/screenshot.png (see $OUT/SCREENSHOT.md)"
