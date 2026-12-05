#!/usr/bin/env bash
# HONEY // apply-preset — use an OpenJarvis starter preset on this machine.
#
# Why this exists: `jarvis init --preset <id>` looks for the preset files inside
# the installed package's data directory, which the PyPI wheel does not ship
# ("Preset 'chat-simple' not found"). Honey carries the seven documented presets
# so you can get one running without a source checkout.
#
#   ./scripts/apply-preset.sh                      # list the presets
#   ./scripts/apply-preset.sh deep-research        # install into ~/.openjarvis/config.toml
#   ./scripts/apply-preset.sh chat-simple --stdout # print it instead of writing
#   ./scripts/apply-preset.sh morning-digest-minimal --dir /etc/openjarvis
#
# The file is a plain OpenJarvis config. Either copy it to
# ~/.openjarvis/config.toml (what this script does, keeping a .bak), or point
# OPENJARVIS_CONFIG at it:
#
#   OPENJARVIS_CONFIG=$PWD/deploy/openjarvis/presets/deep-research.toml jarvis serve

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
PRESET_DIR="$ROOT/deploy/openjarvis/presets"
CONFIG_DIR="${JARVIS_CONFIG_DIR:-$HOME/.openjarvis}"

c_dim=$'\033[2m'
c_cyan=$'\033[36m'
c_red=$'\033[31m'
c_off=$'\033[0m'

presets() {
  find "$PRESET_DIR" -maxdepth 1 -name '*.toml' -printf '%f\n' 2>/dev/null | sed 's/\.toml$//' | sort
}

usage() {
  printf '\n%sHONEY // apply-preset%s\n\n' "$c_cyan" "$c_off"
  printf '  usage: %s <preset> [--stdout] [--dir DIR]\n\n' "$0"
  printf '  available presets:\n'
  while read -r name; do
    desc="$(grep -m1 '^# ' "$PRESET_DIR/$name.toml" | sed 's/^# //')"
    printf '    %-24s %s\n' "$name" "$desc"
  done < <(presets)
  printf '\n'
}

NAME=""
WRITE=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --stdout) WRITE=0; shift ;;
    --dir) CONFIG_DIR="${2:?--dir needs a path}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    -*) printf '%sUnknown option: %s%s\n' "$c_red" "$1" "$c_off"; usage; exit 1 ;;
    *) NAME="$1"; shift ;;
  esac
done

if [[ -z "$NAME" ]]; then
  usage
  exit 0
fi

# Accept "deep-research", "deep-research.toml", or the README's "deep_research".
CANDIDATE="$PRESET_DIR/${NAME%.toml}.toml"
if [[ ! -f "$CANDIDATE" ]]; then
  NORMALISED="$PRESET_DIR/$(printf '%s' "${NAME%.toml}" | tr '_' '-').toml"
  if [[ -f "$NORMALISED" ]]; then
    CANDIDATE="$NORMALISED"
  else
    printf '\n%sunKnown preset: %s%s\n' "$c_red" "$NAME" "$c_off"
    usage
    exit 1
  fi
fi

# Fail early on a malformed file rather than at `jarvis serve` time.
python3 - "$CANDIDATE" <<'PY'
import sys
try:
    import tomllib
except ModuleNotFoundError:  # Python 3.10
    import tomli as tomllib  # type: ignore
with open(sys.argv[1], 'rb') as handle:
    tomllib.load(handle)
PY

if [[ "$WRITE" -eq 0 ]]; then
  cat "$CANDIDATE"
  exit 0
fi

mkdir -p "$CONFIG_DIR"
TARGET="$CONFIG_DIR/config.toml"
if [[ -f "$TARGET" ]]; then
  BACKUP="$TARGET.bak.$(date +%Y%m%d%H%M%S)"
  cp "$TARGET" "$BACKUP"
  printf '  %sbackup%s %s\n' "$c_dim" "$c_off" "$BACKUP"
fi
cp "$CANDIDATE" "$TARGET"

printf '\n  %sinstalled%s %s → %s\n' "$c_cyan" "$c_off" "$(basename "$CANDIDATE")" "$TARGET"
ENGINE="$(grep -m1 '^default *=' "$TARGET" | sed 's/.*"\(.*\)".*/\1/')"
MODEL="$(grep -m1 '^default_model *=' "$TARGET" | sed 's/.*"\(.*\)".*/\1/')"
printf '  %sengine%s  %s\n' "$c_dim" "$c_off" "${ENGINE:-unset}"
printf '  %smodel%s   %s\n' "$c_dim" "$c_off" "${MODEL:-unset}"
printf '\n  next:\n'
printf '    jarvis doctor\n'
printf '    jarvis serve --port 8000\n'
printf '    OPENJARVIS_URL=http://localhost:8000 npm start   # in the Honey checkout\n\n'
