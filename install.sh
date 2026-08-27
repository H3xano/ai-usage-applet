#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

UUID="ai-usage@h3xano"
TARGET="$HOME/.local/share/cinnamon/applets/$UUID"

mkdir -p "$TARGET"
rsync -a --delete \
  --exclude 'test' \
  --exclude '.git*' \
  --exclude 'docs' \
  --exclude 'spices' \
  --exclude '.superpowers' \
  --exclude 'install.sh' \
  --exclude 'package.sh' \
  --exclude '*.md' \
  ./ "$TARGET/"

echo "Installed to $TARGET"
echo "Enable it via Cinnamon Settings -> Applets, or:"
echo "  cinnamon-settings applets"
