# Connect OpenJarvis — the complete wiring guide

Honey is a handset for OpenJarvis. This page is everything you need to go from
"two repos on GitHub" to "I say *Honey* and Tony Stark answers", including the
things that bite people.

```
  📱 Honey (PWA / APK)                    🧠 OpenJarvis (your host)
  ┌────────────────────┐    HTTPS/JSON    ┌───────────────────────────┐
  │ wake word "honey"  │ ───────────────▶ │ /v1/chat/completions      │
  │ HUD, transcript    │                  │ /v1/info  /v1/agents      │
  │ command deck       │ ◀─────────────── │ /v1/skills /v1/savings    │
  └─────────┬──────────┘       SSE        │ /api/digest /api/research │
            │                             └─────────────┬─────────────┘
            │ same-origin /api                           │
            ▼                                            ▼
  ┌────────────────────┐                    ┌───────────────────────────┐
  │ Honey Core (Node)  │ ──── allow-list ▶ │ Ollama / vLLM / cloud API │
  │ persona, keys,     │      tunnel        │ (the actual model)        │
  │ rate limit, SSE    │                    └───────────────────────────┘
  └────────────────────┘
```

**"Connected" means nine things work.** `./scripts/doctor.sh` checks all of them:

```
$ ./scripts/doctor.sh http://localhost:3000 https://my-jarvis.onrender.com oj_sk_…
  ✔ honey health           {"ok":true,"name":"Honey","version":"0.1.0"}
  ✔ honey config           server brain: openjarvis · openjarvis linked: True · wake word “honey”
  ✔ jarvis health          {"status":"ok"}
  ✔ jarvis info            gpt-4o-mini · cloud engine · agent orchestrator
  ! jarvis models          empty list (cloud engine) — Honey falls back to /v1/info
  ✔ jarvis agents          22 registered · 0 running
  ! jarvis skills          none installed — try `jarvis skill install hermes:arxiv`
  ✔ jarvis savings         0 calls · local cost $0.0
  ✔ chat round trip        openjarvis · gpt-4o-mini · “All systems nominal, sir…”
  ! digest                 no digest for today yet — tap ☀ in the app
  ✔ research stream        12 SSE frames (search → synthesis → sources)
```

That run is real: it was produced against OpenJarvis **1.0.4** on the wire while
writing this guide. Everything below is verified against that build.

---

## 1. Fast path (you already host OpenJarvis)

```bash
# on the OpenJarvis host
jarvis auth create-key                 # prints oj_sk_… once — keep it

# on the Honey host / laptop
OPENJARVIS_URL=https://my-jarvis.example.com      # no /v1 needed
OPENJARVIS_API_KEY=oj_sk_…                        # same key
npm start
```

That's it. Setting `OPENJARVIS_URL` **is** the configuration: Honey Core adopts
OpenJarvis as its server brain, and any phone that has never been customised
uses it automatically (the phone defaults to *Server default → auto*).

Verify: `npm run doctor` (or `./scripts/doctor.sh`).

---

## 2. Host the brain (pick one)

### 0. Official one-line installer

```bash
# macOS, Linux, WSL2
curl -fsSL https://open-jarvis.github.io/OpenJarvis/install.sh | bash
# Windows (PowerShell)
irm https://open-jarvis.github.io/OpenJarvis/install.ps1 | iex
```

It sets up `uv`, a virtualenv, Ollama and a starter model (~3 minutes), then
`jarvis doctor` and `jarvis serve` are ready to run. Desktop GUI builds
(`.dmg/.exe/.deb/.rpm/.AppImage`) come from the releases page.

### A. Render blueprint — easiest public URL

`deploy/openjarvis/README.md` walks through importing the repo with
[`render.yaml`](../render.yaml). It runs `jarvis serve --engine cloud --model gpt-4o-mini`
on port 10000 with your `OPENAI_API_KEY`. Free tier sleeps: the first request
after idle takes ~30 s and Honey shows the wait instead of hanging.

Then: `jarvis auth create-key` is **not** available on Render shell in the free
plan — set `OPENJARVIS_REQUIRE_AUTH=0` for a private URL, or put it behind a
shared secret in the URL. If you do get a key, copy it into
`OPENJARVIS_API_KEY` on Honey.

### B. Docker compose — everything on one box

```bash
cd deploy && docker compose up -d --build   # jarvis + ollama + honey
curl -s localhost:8000/health               # {"status":"ok"}
```

The compose file pins Ollama and pulls a starter model; `OPENJARVIS_URL` in the
Honey service already points at `http://jarvis:8000`.

### C. Your own machine — PyPI, three minutes

Verified with Python 3.11 and `openjarvis==1.0.4`:

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install "openjarvis[server]"        # fastapi/uvicorn/pydantic extras
jarvis --version                        # 1.0.4

# pick an engine
jarvis init --engine ollama --no-download --no-scan   # local, private
# or: jarvis init --engine llamacpp / vllm / mlx / lmstudio

jarvis serve --port 8000 --host 0.0.0.0
```

Two gotchas we hit, so you don't:

- **`--preset` needs the source checkout.** The PyPI wheel ships without its
  `configs/` directory, so `jarvis init --preset chat-simple` answers
  *"Preset 'chat-simple' not found"*. Honey ships the seven documented presets
  instead — see [Presets without the source checkout](#presets-without-the-source-checkout).
- **Cloud engines need provider-shaped model names.** `--engine cloud --model
  mock-1` fails with *"Requested engine 'cloud' is unavailable"*, because the
  engine only claims models it can route (`gpt-4o-mini`, `claude-*`, …).
  `--engine cloud --model gpt-4o-mini` works.

Public URL from a laptop, without opening ports:

```bash
cloudflared tunnel --url http://localhost:8000
# → https://something.trycloudflare.com   ← paste this into Honey
```

---

## Presets without the source checkout

`jarvis init --preset …` fails on a PyPI install because the wheel has no
`configs/` directory. Honey carries the seven documented preset files verbatim
(`deploy/openjarvis/presets/`), so either of these works:

```bash
# A. install into ~/.openjarvis/config.toml (keeps a timestamped .bak)
./scripts/apply-preset.sh deep-research
./scripts/apply-preset.sh morning-digest-linux --dir /etc/openjarvis

# B. leave your config alone and point the process at the file
OPENJARVIS_CONFIG=$PWD/deploy/openjarvis/presets/chat-simple.toml jarvis serve
```

`./scripts/apply-preset.sh` with no arguments lists all seven, accepts
`deep_research` or `deep-research`, validates the TOML before writing, and
prints the engine/model it installed. Verified against OpenJarvis 1.0.4: the
`OPENJARVIS_CONFIG` form boots a server that honours the file's engine, model
and port.

Presets assume Ollama. On a key-only host, edit `[engine] default = "cloud"`
and set `[intelligence] default_model` to a name your provider recognises.

## Skills, for real

```bash
jarvis skill install hermes:arxiv                  # clones the registry, installs one skill
jarvis skill sync hermes --category research       # bulk: arxiv, competitor-news-monitor, grounded-citations
jarvis skill list                                  # what is actually installed
jarvis skill remove arxiv
jarvis skill bench …                               # see the note below
```

Verified end-to-end on 1.0.4: `hermes:arxiv` installs to
`~/.openjarvis/skills/hermes/arxiv`, and `sync --category research` imported
2/3 skills (the third was already installed).

**Three things that will confuse you:**

- **`/v1/skills` stays empty.** The endpoint lists an in-process Python
  `SkillRegistry`; nothing ever registers the files in `~/.openjarvis/skills/`
  into it, so CLI installs never appear over HTTP. Confirm on the host with
  `jarvis skill list`, then tell Honey what you have:
  `HONEY_SKILLS=arxiv,grounded-citations` — the command deck shows that list
  (labelled *declared*) and explains why the API is blank.
- **`jarvis bench skills` defaults to Ollama.** It has its own `--engine` and
  `--model` flags, so on a cloud host:
  `jarvis bench skills --engine cloud --model gpt-4o-mini --max-samples 5 --seeds 42`.
  It writes a markdown report (`--output-dir`).
- **`jarvis optimize skills --policy dspy` needs the extra:**
  `pip install "openjarvis[learning-dspy]"`.

## 3. Lock the door

```bash
jarvis auth create-key        # → "API key generated: oj_sk_…"
jarvis auth revoke-key        # rotate or remove
```

The key is written to `~/.openjarvis/config.toml` (mode `0600`). After a
restart, **every `/v1` route requires** `Authorization: Bearer oj_sk_…`:

```bash
curl -s https://my-jarvis.example.com/v1/info
# 401 {"detail":"Missing Authorization header"}
curl -s -H "Authorization: Bearer oj_sk_…" https://my-jarvis.example.com/v1/info
# {"model":"gpt-4o-mini","agent":"orchestrator","engine":"cloud"}
```

Honey never ships that key to the browser when it is configured server-side.

---

## 4. Point Honey at it

### Option A — server-side credentials (recommended)

`.env` on the Honey host:

```ini
OPENJARVIS_URL=https://my-jarvis.example.com
OPENJARVIS_API_KEY=oj_sk_…
# optional: pin the model/agent instead of auto-detecting
OPENJARVIS_MODEL=
OPENJARVIS_AGENT=orchestrator
```

Restart Honey. `GET /api/system/config` now reports
`"openjarvis": {"configured": true}` and `"serverBrain": {"available": true, "provider": "openjarvis"}`.

Phones that are still on **Server default** pick it up on their own — no
re-linking, no key on the device.

### Option B — from the phone

**⚙ → Brain → OpenJarvis**, then:

| Field | What to paste |
| --- | --- |
| Endpoint | `https://my-jarvis.example.com` — the bare host. Honey adds `/v1` if it's missing; a URL that already ends in `/v1` is left alone. |
| API key | `oj_sk_…` (or blank if the server has auth disabled) |
| Test link | calls `/v1/models`, then `/v1/info`, then a 8-token round trip. Shows the model and latency. |

Credentials stay in this browser/phone and are relayed per request as
`X-OpenJarvis-Url` / `X-OpenJarvis-Key`. A phone-supplied brain always wins over
the server default — handy for pointing one device at a different core.

### Which model gets used

An empty model field (or `OPENJARVIS_MODEL=auto`) means **pick the best one on
offer**. Honey ranks what `/v1/models` returns — capable families first
(Claude Opus/Sonnet, GPT-5, o3/o4, Gemini Pro, DeepSeek R1, Qwen 72B+, Llama 70B),
small variants pushed down (`mini`, `nano`, `4b`…), embeddings/whisper/TTS
excluded — and only then falls back to `/v1/info` and the provider default. So
`gpt-4o` beats `gpt-4o-mini`, `qwen3:8b` beats `llama3.2:1b`, and an
`text-embedding-3-small` never becomes your chat brain.

OpenJarvis also publishes its own ranking at `GET /v1/recommended-model`; the
deck's System tab shows it as **Best model here** with the reason it gave, so
you can compare that with what Honey picked.

To pin one anyway: Settings → Model, or `OPENJARVIS_MODEL=` in `.env`.

### Why these three fallbacks exist

`/v1/models` is the normal way to learn the model name, but OpenJarvis with a
cloud engine returns an **empty list** while still being bound to a model. So
Honey asks `/v1/info` next, and only then falls back to the provider default.
That detail is why "Test link" succeeds against a real OpenJarvis instead of
saying *"reports no models"*.

---

## 5. Make every capability work

| Capability | Needs | How to check |
| --- | --- | --- |
| Chat, voice replies | a brain (above), HTTPS for the mic | `npm run doctor` → *chat round trip* |
| Wake word "honey" | Chrome / Edge / Android (Web Speech API), mic permission, HTTPS | say *Honey* — the chip turns green |
| iOS wake word | the Expo shell (`mobile/`), not Safari | `cd mobile && npx expo run:ios` |
| Morning briefing | `morning_digest` agent + a voice on the host | `jarvis digest --fresh`, then ☀ in the app |
| Briefing schedule | `jarvis scheduler` / `GET /api/digest/schedule` | deck → System, or the schedule endpoint |
| Deep research | the search tool (`ddgs` ships in the wheel; Tavily optional) | say *research solid-state batteries* |
| Skills | host-side install | `jarvis skill install hermes:arxiv`, then deck → Skills |
| Channels | provider tokens on the host | `jarvis channel add telegram …` then deck → System |
| Savings | `telemetry.db` from local inference | deck → System → *Local-first savings* |
| Installable app | `npm run build` + HTTPS | browser → *Add to Home Screen* |
| APK / stores | `EXPO_PUBLIC_HONEY_URL` pointing at your deployed Honey | `cd mobile && eas build -p android --profile preview` |
| Cross-device history | Supabase keys | `deploy/supabase.sql`, then `SUPABASE_URL` |

Digest specifics, because it is the most fragile:

```bash
jarvis digest --fresh        # force-generate now; prints where the artifact landed
jarvis digest                # read it in the terminal
```

- Generation runs the whole `morning_digest` agent — allow ~240 s the first time
  (Honey's proxy already does).
- `POST /api/digest/generate` returns `{"status":"ok","text":…}` even when the
  audio render fails; Honey then reads the text with the phone's own voice.
- `GET /api/digest` → `404 {"detail":"No digest for today"}` is normal before the
  first run of the day. The app treats it as "build one", not as an error.

---

## 6. Troubleshooting (real messages, real causes)

| What you see | Cause | Fix |
| --- | --- | --- |
| `Link failure: Unexpected token '<', "<!DOCTYPE "… is not valid JSON` | the base URL pointed at OpenJarvis's web UI, not the API (missing `/v1`), or a proxy returned an HTML error page | current Honey adds `/v1` automatically — if it persists, check the URL ends up at `/v1/chat/completions` |
| `Link failure: This operation was aborted` | builds before this one aborted the upstream request the moment the request body finished | update Honey (`git pull && npm install`) |
| `OpenJarvis reports no models. Is a model pulled?` | `/v1/models` empty **and** `/v1/info` had no model — the inference engine is down | start `ollama serve` / vLLM, or set `OPENJARVIS_MODEL` |
| `jarvis serve` → `No inference engine available` | no engine configured or reachable | `jarvis init --engine ollama`, or `--engine cloud` with a provider key |
| `401 {"detail":"Missing Authorization header"}` | the host has an API key but Honey doesn't | `jarvis auth create-key`, then `OPENJARVIS_API_KEY` (or the phone's key field) |
| `401 {"detail":"Invalid API key"}` | key revoked or from another install | re-create it, update Honey |
| Honey returns `503 {"error":"No OpenJarvis server configured."}` | `OPENJARVIS_URL` empty on the server and no per-phone override | set it, or use ⚙ → Brain → OpenJarvis |
| Settings says **Linked** but chat still fails / answers from the offline core | “Linked” only proves the *browser* reached the provider with that key; the phone may be on **Server default** while the deployment has no key | set `OPENROUTER_API_KEY` (or another alias) on the host, or pick the provider in ⚙ → Brain. Deck → System → **Brains** names both brains |
| Auto-picked model 402s / is too expensive | blank model = best ranked model, which can be a premium tier | pin a model in Settings or `HONEY_MODEL=anthropic/claude-sonnet-4.5` |
| Deck says *OpenJarvis not linked* but chat works | phone is using its own provider, server has none | expected; link the server for the deck, or ignore |
| Digest bar: *no briefing yet* | 404 before the first generation | tap ☀ / *rebuild* |
| Digest text but no audio | host TTS not configured (`kokoro`, OpenAI speech, …); `/api/digest/audio` answers `500 text/plain`, or logs `RuntimeError: File at path . is not a file` | expected on a fresh host — Honey speaks the text with the device voice |
| Mic blocked / wake word dead | page served over plain HTTP on a non-localhost host | HTTPS or `http://localhost`; LAN IPs need the native shell |
| Phone can't reach `http://192.168.x.x:3000` | different network, or cleartext blocked | same Wi-Fi + APK (allows cleartext) + `HONEY_CORS_ORIGINS` |
| Research dies instantly with `num_ctx` / *unexpected keyword argument* | OpenJarvis 1.0.x's research agent passes an Ollama-only parameter to cloud engines | research needs a local engine (Ollama/vLLM); chat is unaffected. Honey explains this instead of showing the raw `TypeError` |
| `429` from `/api/chat` | rate limit (40/min/IP) | raise `HONEY_CHAT_PER_MINUTE` |
| First request on Render takes 30 s | free tier cold start | warm it with a cron ping, or use a paid instance |
| `Preset 'chat-simple' not found` | PyPI wheel lacks `configs/` | `./scripts/apply-preset.sh chat-simple`, or `OPENJARVIS_CONFIG=deploy/openjarvis/presets/chat-simple.toml jarvis serve` |
| Skills install fine but the deck shows none | `/v1/skills` reads an in-process registry on 1.0.x, so it is always empty | `jarvis skill list` on the host, then set `HONEY_SKILLS=…` |
| `jarvis bench skills` → *No inference engine available* | the bench defaults to Ollama and ignores `serve --engine` | add `--engine cloud --model gpt-4o-mini` (or start Ollama) |

---

## 7. Environment reference

| Variable | Default | What it does |
| --- | --- | --- |
| `OPENJARVIS_URL` | — | OpenJarvis API root (no `/v1` required). **Setting this alone activates the server brain.** |
| `OPENJARVIS_API_KEY` | — | `oj_sk_…` from `jarvis auth create-key` |
| `OPENJARVIS_MODEL` | auto | pin the model (otherwise `/v1/models` → `/v1/info`) |
| `OPENJARVIS_AGENT` | — | sent as the `agent` hint on chat requests |
| `HONEY_PROVIDER` | derived | force a brain: `openai`, `groq`, `openrouter`, `gemini`, `anthropic`, `ollama`, `custom` |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | — | aliases for `HONEY_API_KEY`; the provider is inferred from the first key present, so one env var is a complete brain |
| `OPENROUTER_MODEL` / `OPENAI_MODEL` / `GROQ_MODEL` / `ANTHROPIC_MODEL` / `GEMINI_MODEL` | — | aliases for `HONEY_MODEL` |
| `HONEY_API_KEY` / `HONEY_BASE_URL` / `HONEY_MODEL` | — | used when `HONEY_PROVIDER` is a hosted provider |
| `HONEY_ACCESS_TOKEN` | — | shared secret the phone must send (`X-Honey-Token`) |
| `HONEY_STRICT_URLS=1` | off | reject private/loopback brain URLs (public deployments) |
| `HONEY_CORS_ORIGINS` | same-origin | extra origins for the native shell |
| `HONEY_CHAT_PER_MINUTE` | 40 | per-IP rate limit |
| `HONEY_UPSTREAM_TIMEOUT_MS` | 90000 | brain timeout (digest/research get 240 s) |
| `HONEY_MAX_MESSAGES` | 24 | conversation window sent upstream |
| `HONEY_SKILLS` | — | comma-separated skills installed on the host, shown in the deck (see above) |
| `HONEY_WAKE_WORD` | honey | the phrase the phone listens for |
| `HONEY_DEMO_ENGINE=off` | on | disable the offline fallback core |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | — | cross-device history |

Precedence for the brain, highest first: **phone-supplied config → server env →
offline core**. The offline core is always there, so a dead brain degrades to a
useful assistant instead of a dead screen.

---

## 8. The last mile

- **Public deployment:** `HONEY_STRICT_URLS=1` + `HONEY_ACCESS_TOKEN`, and link
  OpenJarvis with its own key. Two locks, two secrets.
- **Native app:** set `EXPO_PUBLIC_HONEY_URL` to your deployed Honey and rebuild —
  the APK loads the same UI, so a server-side brain change needs no new build.
- **Health monitoring:** `GET /api/health` (Honey) and `GET /health`
  (OpenJarvis) are both flat JSON — point UptimeRobot at either.

Still stuck? Run the doctor and paste its output — it names the failing hop:

```bash
npm run doctor
# or
HONEY_URL=https://honey.example.com OPENJARVIS_URL=https://jarvis.example.com \
OPENJARVIS_API_KEY=oj_sk_… HONEY_ACCESS_TOKEN=… ./scripts/doctor.sh
```
