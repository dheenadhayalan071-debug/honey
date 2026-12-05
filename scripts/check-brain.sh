#!/usr/bin/env bash
# Verify an OpenJarvis endpoint and print exactly what to paste into Honey.
#
#   ./scripts/check-brain.sh https://my-jarvis.onrender.com <api-key>
#   OPENJARVIS_URL=… OPENJARVIS_API_KEY=… ./scripts/check-brain.sh

set -euo pipefail

URL="${1:-${OPENJARVIS_URL:-}}"
KEY="${2:-${OPENJARVIS_API_KEY:-}}"

if [[ -z "$URL" ]]; then
  read -r -p "OpenJarvis API root (https://…): " URL
fi
if [[ -z "$KEY" ]]; then
  read -r -s -p "OPENJARVIS_API_KEY: " KEY
  echo
fi

URL="${URL%/}"
printf '\n\033[36mHONEY // brain check\033[0m\n'
printf '  endpoint  %s\n' "$URL"

health="$(curl -fsS --max-time 20 "$URL/health" 2>/dev/null || true)"
if [[ -z "$health" ]]; then
  printf '  health    \033[31mFAILED\033[0m (no response — is the server up and public?)\n\n'
  exit 1
fi
printf '  health    \033[32m%s\033[0m\n' "$health"

models="$(curl -fsS --max-time 20 "$URL/v1/models" -H "Authorization: Bearer $KEY" 2>/dev/null || true)"
if [[ -z "$models" ]]; then
  printf '  models    \033[31mFAILED\033[0m (auth rejected or endpoint wrong)\n\n'
  exit 1
fi

python3 - "$models" <<'PY'
import json, sys
data = json.loads(sys.argv[1])
ids = [m.get("id") for m in data.get("data", [])]
print("  models    " + ", ".join(ids[:6]) + (" …" if len(ids) > 6 else ""))
PY

printf '\n\033[36mPaste into Honey → Settings → Brain → OpenJarvis\033[0m\n'
printf '  Endpoint  %s\n' "$URL"
printf '  API key   %s\n\n' "$KEY"
