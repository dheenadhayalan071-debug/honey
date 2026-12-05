#!/usr/bin/env bash
# HONEY // doctor — prove the whole chain works, end to end.
#
#   ./scripts/doctor.sh                                  # Honey on :3000, env for the rest
#   ./scripts/doctor.sh http://localhost:3000 https://my-jarvis.onrender.com oj_sk_…
#
# Environment (all optional):
#   HONEY_URL              Honey Core base URL      (default http://localhost:3000)
#   HONEY_ACCESS_TOKEN     sent as X-Honey-Token when the server is locked down
#   OPENJARVIS_URL         your OpenJarvis API root (https://… , no /v1 needed)
#   OPENJARVIS_API_KEY     oj_sk_… from `jarvis auth create-key`
#
# Checks, in order: Honey health → Honey config/brain → OpenJarvis info, models,
# agents, skills, savings → a real chat round trip → digest availability →
# a research stream. Exit code 1 if anything is broken.

set -uo pipefail

HONEY="${1:-${HONEY_URL:-http://localhost:3000}}"
OJ="${2:-${OPENJARVIS_URL:-}}"
OJ_KEY="${3:-${OPENJARVIS_API_KEY:-}}"
HONEY_TOKEN="${HONEY_ACCESS_TOKEN:-}"

HONEY="${HONEY%/}"
OJ="${OJ%/}"

OK=0
WARN=0
FAIL=0

c_ok=$'\033[32m✔\033[0m'
c_warn=$'\033[33m!\033[0m'
c_fail=$'\033[31m✘\033[0m'
c_dim=$'\033[2m'
c_off=$'\033[0m'

ok()   { OK=$((OK + 1));   printf '  %s %-22s %s\n' "$c_ok"   "$1" "$2"; }
warn() { WARN=$((WARN + 1)); printf '  %s %-22s %s\n' "$c_warn" "$1" "$2"; }
fail() { FAIL=$((FAIL + 1)); printf '  %s %-22s %s\n' "$c_fail" "$1" "$2"; }
info() { printf '  %s %-22s %s\n' "$c_dim·$c_off" "$1" "$2"; }

honey_headers=()
[[ -n "$HONEY_TOKEN" ]] && honey_headers+=(-H "X-Honey-Token: $HONEY_TOKEN")
oj_headers=()
[[ -n "$OJ_KEY" ]] && oj_headers+=(-H "Authorization: Bearer $OJ_KEY")

# GET into $BODY/$CODE without tripping `set -e`.
probe() {
  local url="$1"
  shift
  BODY="$(mktemp)"
  CODE="$(curl -sS --max-time 25 -o "$BODY" -w '%{http_code}' "$@" "$url" 2>/dev/null || echo 000)"
}

json() { python3 -c "import json,sys;d=json.load(open('$BODY'));print($1)" 2>/dev/null || true; }

printf '\n\033[36mHONEY // doctor\033[0m\n'
printf '  %-22s %s\n' "honey" "$HONEY"
[[ -n "$OJ" ]] && printf '  %-22s %s\n' "openjarvis" "$OJ"
[[ -n "$OJ_KEY" ]] && printf '  %-22s %s\n' "api key" "set (${OJ_KEY:0:8}…)"
[[ -n "$HONEY_TOKEN" ]] && printf '  %-22s %s\n' "honey token" "set"
printf '\n'

# ------------------------------------------------------------------ honey core

probe "$HONEY/api/health"
if [[ "$CODE" == "200" ]]; then
  ok "honey health" "$(head -c 120 "$BODY")"
else
  fail "honey health" "no answer from $HONEY/api/health (${CODE}) — is Honey Core running?"
  printf '\n%sNothing else can be checked without Honey Core.%s\n\n' "$c_dim" "$c_off"
  exit 1
fi

probe "$HONEY/api/system/config" "${honey_headers[@]}"
if [[ "$CODE" == "200" ]]; then
  SERVER_BRAIN="$(json "d['serverBrain']['available']")"
  SERVER_PROVIDER="$(json "d['serverBrain'].get('provider') or 'none'")"
  OJ_CONFIGURED="$(json "d['openjarvis']['configured']")"
  NEEDS_TOKEN="$(json "d['requiresToken']")"
  WAKE="$(json "d['wakeWord']")"
  if [[ "$SERVER_BRAIN" == "True" ]]; then
    ok "honey config" "server brain: $SERVER_PROVIDER · openjarvis linked: $OJ_CONFIGURED · wake word “$WAKE”"
    if [[ -z "$OJ" ]]; then
      OJ_PROBE_VIA_PROXY=1
    fi
  else
    warn "honey config" "no server brain — phones will answer from the offline core (set OPENJARVIS_URL)"
  fi
  if [[ "$NEEDS_TOKEN" == "True" && -z "$HONEY_TOKEN" ]]; then
    warn "honey auth" "this server requires HONEY_ACCESS_TOKEN; set the same value in Settings"
  fi
else
  fail "honey config" "GET /api/system/config → ${CODE}"
fi

# ------------------------------------------------------------------- openjarvis

if [[ -n "$OJ" ]]; then
  probe "$OJ/health" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    ok "jarvis health" "$(head -c 80 "$BODY")"
  else
    fail "jarvis health" "$OJ/health → ${CODE}${BODY:+ $(head -c 100 "$BODY")}"
  fi

  probe "$OJ/v1/info" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    OJ_MODEL="$(json "d.get('model')")"
    OJ_ENGINE="$(json "d.get('engine')")"
    OJ_AGENT="$(json "d.get('agent')")"
    ok "jarvis info" "$OJ_MODEL · ${OJ_ENGINE:-?} engine · agent ${OJ_AGENT:-none}"
  elif [[ "$CODE" == "401" || "$CODE" == "403" ]]; then
    fail "jarvis info" "auth rejected (${CODE}) — run \`jarvis auth create-key\` and pass that key"
  else
    fail "jarvis info" "/v1/info → ${CODE}"
  fi

  probe "$OJ/v1/models" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    COUNT="$(json "len(d.get('data') or [])")"
    if [[ "${COUNT:-0}" -gt 0 ]]; then
      ok "jarvis models" "$COUNT available"
    else
      warn "jarvis models" "empty list (cloud/local engine not enumerating) — Honey falls back to /v1/info"
    fi
  else
    warn "jarvis models" "/v1/models → ${CODE}"
  fi

  probe "$OJ/v1/agents" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    REG="$(json "len(d.get('registered') or [])")"
    RUN="$(json "len(d.get('running') or [])")"
    ok "jarvis agents" "$REG registered · $RUN running"
  else
    warn "jarvis agents" "/v1/agents → ${CODE} (needs the admin-tools build)"
  fi

  probe "$OJ/v1/skills" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    SKILLS="$(json "len(d.get('skills') or [])")"
    if [[ "${SKILLS:-0}" -gt 0 ]]; then
      ok "jarvis skills" "$SKILLS installed"
    elif [[ -n "${HONEY_SKILLS:-}" ]]; then
      ok "jarvis skills" "API lists 0 (known 1.0.x registry gap) · Honey shows declared: $HONEY_SKILLS"
    else
      warn "jarvis skills" "/v1/skills reports 0 — on 1.0.x it lists an in-process registry, so check \`jarvis skill list\` and set HONEY_SKILLS"
    fi
  else
    fail "jarvis skills" "/v1/skills → ${CODE}"
  fi

  probe "$OJ/v1/savings" "${oj_headers[@]}"
  if [[ "$CODE" == "200" ]]; then
    CALLS="$(json "d.get('total_calls')")"
    ok "jarvis savings" "${CALLS:-0} calls · local cost \$$(json "d.get('local_cost')" || echo 0)"
  else
    warn "jarvis savings" "/v1/savings → ${CODE} (telemetry.db missing?)"
  fi
fi

# --------------------------------------------------------------- chat round trip

probe "$HONEY/api/chat" "${honey_headers[@]}" \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"doctor check — reply with one short sentence"}],"brain":{},"stream":false}'
if [[ "$CODE" == "200" ]]; then
  CHAT_PROVIDER="$(json "(d.get('brain') or {}).get('provider')")"
  CHAT_MODEL="$(json "(d.get('brain') or {}).get('model') or 'auto'")"
  CHAT_TEXT="$(json "(d.get('text') or '')[:80]")"
  CHAT_ERR="$(json "d.get('error') or ''")"
  if [[ "$CHAT_PROVIDER" == "demo" ]]; then
    warn "chat round trip" "answered by the offline core — link a brain to get real intelligence"
  elif [[ -n "$CHAT_ERR" ]]; then
    fail "chat round trip" "$CHAT_ERR"
  else
    ok "chat round trip" "$CHAT_PROVIDER · $CHAT_MODEL · “$CHAT_TEXT…”"
  fi
else
  fail "chat round trip" "POST /api/chat → ${CODE}$(head -c 120 "$BODY")"
fi

# ----------------------------------------------------------------------- digest

probe "$HONEY/api/jarvis/api/digest" "${honey_headers[@]}" -H "X-OpenJarvis-Url: $OJ"
case "$CODE" in
  200) ok "digest" "ready — $(json "len(d.get('sections') or [])") sections, audio: $(json "d.get('audio_available')")" ;;
  404) warn "digest" "no digest for today yet — tap ☀ in the app (runs morning_digest)" ;;
  503) warn "digest" "OpenJarvis not linked on this Honey server" ;;
  401) fail "digest" "auth rejected — check OPENJARVIS_API_KEY / X-OpenJarvis-Key" ;;
  *)   warn "digest" "GET /api/digest → ${CODE}" ;;
esac

# --------------------------------------------------------------------- research

RESEARCH="$(curl -sS --max-time 30 -o "$BODY" -w '%{http_code}' \
  "${honey_headers[@]}" -H 'Content-Type: application/json' \
  -d '{"query":"what is a solid-state battery"}' \
  "$HONEY/api/jarvis/api/research" 2>/dev/null || echo 000)"
CODE="$RESEARCH"
RESEARCH_ERR="$(grep -oE '"message": *"[^"]*"' "$BODY" 2>/dev/null | head -1 | sed 's/"message": *"//; s/"$//')"
SYNTH="$(grep -c '"type": *"synthesis"' "$BODY" 2>/dev/null || true)"
if [[ "$CODE" == "200" ]]; then
  if [[ "${SYNTH:-0}" -gt 0 ]]; then
    ok "research stream" "$SYNTH synthesis chunks (search → synthesis → sources)"
  elif [[ -n "$RESEARCH_ERR" ]]; then
    if [[ "$RESEARCH_ERR" == *num_ctx* ]]; then
      warn "research stream" "host crashed on cloud engine (num_ctx) — expected on 1.0.x; chat still works, use a local engine for research"
    else
      warn "research stream" "${RESEARCH_ERR:0:110}"
    fi
  else
    warn "research stream" "200 but no synthesis chunks — check the search tool on the host"
  fi
elif [[ "$CODE" == "503" ]]; then
  warn "research stream" "OpenJarvis not linked on this Honey server"
else
  warn "research stream" "POST /api/research → ${CODE}$(head -c 120 "$BODY" 2>/dev/null)"
fi

# ---------------------------------------------------------------------- verdict

TOTAL=$((OK + WARN + FAIL))
printf '\n  %s%s%s\n' "$c_dim" "────────────────────────────────────────────────────────" "$c_off"
printf '  %d checks · ' "$TOTAL"
printf '\033[32m%d ok\033[0m · ' "$OK"
printf '\033[33m%d warning(s)\033[0m · ' "$WARN"
printf '\033[31m%d failed\033[0m\n\n' "$FAIL"

if [[ "$FAIL" -gt 0 ]]; then
  printf '  Next steps: docs/CONNECT.md → “Troubleshooting”.\n\n'
  exit 1
fi
if [[ "$WARN" -gt 0 ]]; then
  printf '  Usable now. Warnings mean optional features (digest, skills, research) need host setup.\n\n'
  exit 0
fi
printf '  Everything checks out. Say “Honey”.\n\n'
