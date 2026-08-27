#!/usr/bin/env bash
set -euo pipefail

UUID="ai-usage@local"
TARGET="$HOME/.local/share/cinnamon/applets/$UUID"

mkdir -p "$TARGET"
rsync -a --delete \
  --exclude 'test' \
  --exclude '.git' \
  --exclude 'docs' \
  ./ "$TARGET/"

echo "Installed to $TARGET"
echo "Enable it via Cinnamon Settings -> Applets, or:"
echo "  cinnamon-settings applets"
