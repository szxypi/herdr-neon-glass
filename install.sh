#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
UNINSTALL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --home)
      if [ $# -lt 2 ]; then
        echo "Missing argument for --home" >&2
        exit 1
      fi
      HERDR_HOME="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: ./install.sh [--home <herdr-app-dir>] [--uninstall]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

MODS=(
  neonglass-chrome
  neonglass-sidebar
  neonglass-tabs
  neonglass-pane
  neonglass-status
  neonglass-studio
)

if [ "$UNINSTALL" -eq 1 ]; then
  rm -f "$HERDR_HOME/layouts/neon-glass.json" \
        "$HERDR_HOME/layouts/neon-glass.svg" \
        "$HERDR_HOME/themes/neon-glass.json"
  for mod in "${MODS[@]}"; do
    rm -rf "$HERDR_HOME/mods/$mod"
  done
  echo "Removed herdr-neon-glass from $HERDR_HOME."
  echo "Custom wallpapers in $HERDR_HOME/backgrounds were kept."
  exit 0
fi

mkdir -p "$HERDR_HOME/layouts" "$HERDR_HOME/themes" "$HERDR_HOME/mods"

cp -f "$SCRIPT_DIR/layouts/neon-glass.json" "$HERDR_HOME/layouts/neon-glass.json"
cp -f "$SCRIPT_DIR/layouts/neon-glass.svg" "$HERDR_HOME/layouts/neon-glass.svg"
cp -f "$SCRIPT_DIR/themes/neon-glass.json" "$HERDR_HOME/themes/neon-glass.json"

for mod in "${MODS[@]}"; do
  rm -rf "$HERDR_HOME/mods/$mod"
  cp -R "$SCRIPT_DIR/mods/$mod" "$HERDR_HOME/mods/$mod"
done

if command -v herdr-app >/dev/null 2>&1; then
  for mod in "${MODS[@]}"; do
    herdr-app check "$HERDR_HOME/mods/$mod"
  done
fi

echo "Installed herdr-neon-glass into $HERDR_HOME."
echo "Switch layout in Herdr: Settings -> Layouts -> neon-glass (or press Ctrl+Shift+L / Cmd+Shift+L)."
