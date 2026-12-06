# H O N E Y

**A voice-first, Stark-grade personal assistant for your phone — built on [OpenJarvis](https://github.com/open-jarvis/OpenJarvis).**

Say *"Honey"*, ask, and get an answer out loud. Iron Man HUD, installable app,
runs from your home screen with no app store, no account, and — if you host the
brain yourself — no data leaving your network.

```
   ┌──────────────────────────┐        ┌──────────────────────────┐
   │  📱 Honey (PWA)          │  HTTPS │  🧠 OpenJarvis           │
   │  phone, offline shell    │ ─────▶ │  FastAPI, OpenAI-        │
   │  voice in / voice out    │        │  compatible /v1/chat     │
   │  wake word: "honey"      │ ◀───── │  models, tools, agents   │
   └──────────────────────────┘ tokens └──────────────────────────┘
                 │
                 │  same-origin /api
                 ▼
        Honey Core (Node) — persona, streaming SSE, provider
        adapters, rate limits, optional Supabase history
```

- **Voice-first.** Wake word, push-to-talk, spoken replies with a British-accented
  voice when the device has one. Text always available as a fallback.
- **Actually useful offline.** The bundled Honey Core answers time, maths, timers,
  notes, dice and protocol banter with zero keys and zero network.
- **One brain away from Jarvis.** Point it at your OpenJarvis endpoint (Render,
  VPS, laptop + tunnel) or drop in an OpenAI / Groq / OpenRouter / Gemini /
  Anthropic / Ollama key.
- **Installable.** Web app manifest + service worker → *Add to Home Screen* gives a
  full-screen, offline-capable app on iOS and Android. Or install the native shell
  from an APK / the stores (see below).
- **Morning briefing, in the HUD.** OpenJarvis renders your digest to audio; Honey
  plays it inside the reactor interface with a scrubber, and falls back to reading
  the text aloud when the brain has no voice.
- **The whole OpenJarvis surface, one thumb away.** A **command deck** (brain chip or
  grid button) shows engine/model/agent, channels, local-first savings, all **eight
  built-in agents**, installed **skills**, and the preset families — and it runs
  **deep research** on demand, streaming citations into the transcript.
- **Cloud-ready.** One-command Vercel deploy for the app, Docker compose for the
  full Ollama + OpenJarvis + Honey stack, Render blueprints for both halves.

---

## Quick start (2 minutes, no keys)

```bash
npm install
npm run dev            # http://localhost:3000
```

Open it, tap the reactor, allow the microphone, and say:

| Say | What happens |
| --- | --- |
| *"Honey, status report"* | Battery, network, clock, link state |
| *"Honey, what's 12 times 7… percent of 240"* | Arithmetic on the offline core |
| *"Honey, set a timer for 5 minutes"* | Countdown pill, alarm, spoken announcement |
| *"Honey, note that the suit needs a polish"* | Filed to notes, readable later |
| *"Honey, house party protocol"* | You'll see |

No microphone? Type. No voice engine in your browser? Type. It all works.

### Production build / installable app

```bash
npm run build && npm start    # http://localhost:3000, service worker live
```

Chrome will offer **Install**; iOS Safari → Share → *Add to Home Screen*.

> Microphones require a secure context: `https://…` or `localhost`. A tunnel
> (Cloudflare, ngrok) or any HTTPS deploy satisfies this; a bare LAN IP does not.

---

## Connect the real brain

### 1. Host OpenJarvis

Three recipes, all documented in [`deploy/openjarvis/README.md`](deploy/openjarvis/README.md):

| Recipe | Time | Notes |
| --- | --- | --- |
| **Render blueprint** (no GPU) | ~10 min | Uses the `cloud` engine + `gpt-4o-mini`. Free tier sleeps. |
| **Docker + Ollama** on your own box | ~20 min | Fully private, GPU optional: `cd deploy && docker compose up -d --build` |
| **Laptop + tunnel** | ~5 min | `jarvis serve` + `cloudflared tunnel`. Nothing leaves your machine. |

You'll finish with an **API root** (e.g. `https://my-jarvis.onrender.com`) and an
**`OPENJARVIS_API_KEY`**. Verify both:

```bash
./scripts/check-brain.sh https://my-jarvis.onrender.com "$OPENJARVIS_API_KEY"
npm run doctor                     # the full chain: Honey → OpenJarvis → model
```

### 2. Point Honey at it

**Full walkthrough, including every error message and its fix:
[`docs/CONNECT.md`](docs/CONNECT.md).** The short version:

```bash
# Honey host — this one line is the whole configuration
OPENJARVIS_URL=https://my-jarvis.example.com
OPENJARVIS_API_KEY=oj_sk_…        # from `jarvis auth create-key`
npm start
```

Phones on **Server default** adopt it automatically; you can still override per
device.

**From the phone:** ⚙ → Brain → **OpenJarvis** → paste endpoint + key → **Test link**.

**Or lock it down on the server** (recommended): set `OPENJARVIS_URL` and
`OPENJARVIS_API_KEY` in `.env`, then choose **Server default** on the phone. The
OpenJarvis key then never touches the browser.

Honey auto-detects the model from `/v1/models`; override it in Settings if you
want a specific one.

### 2b. Or use OpenRouter (no Jarvis host needed)

One key, every frontier model — the fastest way to give the deployment a brain:

```bash
# On the server (Vercel → Project → Settings → Environment Variables, or .env)
OPENROUTER_API_KEY=sk-or-…        # provider is inferred — HONEY_PROVIDER is optional
OPENROUTER_MODEL=anthropic/claude-sonnet-4.5   # optional; blank = rank the catalogue
```

Then leave the phone on **Server default**. The key stays on the server and the
browser never sees it. Prefer keeping the key on the device? ⚙ → Brain →
**OpenRouter** → paste `sk-or-…` → **Test link** — Honey answers on the best
chat model it finds, then pins that model in the Model field so you can see
exactly what is running. With no model pinned, auto-selection ranks the
catalogue by capability and skips embeddings, moderation, audio and image
models; it deliberately prefers Sonnet-class models over Opus/ultra/reasoning
priced tiers — pin `HONEY_MODEL` (or the Model field) when you want the
expensive one on purpose.

`OPENAI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`
work the same way; the first one present wins unless `HONEY_PROVIDER` says
otherwise. Deck → System → **Brains** shows which key each brain is running on.

---

## Morning briefing (OpenJarvis digest, played in the HUD)

OpenJarvis ships a `morning_digest` agent that merges mail, calendar, health and
news into one script, then renders it to audio. Honey surfaces the whole thing:

- Tap ☀ in the header (`/api/digest` → `/generate` → `/audio` under the hood), or
  tap **Morning briefing** in the empty state, or just say *"Honey, morning briefing"*
  — the intent is detected on the phone, so it works without spending a token.
- The briefing bar shows the model and voice, a live scrubber, play/pause, and a
  **rebuild** button that forces a fresh run of the agent.
- Audio is fetched as a blob through Honey Core (so the OpenJarvis key never
  reaches the browser) and played inline — it works in the native shell too.
- No audio? The transcript still gets the full text, and one tap reads it aloud
  with the phone's own TTS.
- Wake-word listening pauses while the briefing plays and re-arms when it ends.

Endpoints used: `GET /api/jarvis/api/digest`, `POST …/generate`,
`GET …/audio`. Generation runs the full agent, so it can take a minute — the HUD
says so instead of hanging silently. If OpenJarvis isn't linked yet, the bar shows
exactly where to connect it.

---

## Command deck — agents, skills, deep research

Tap the brain chip (or the ▦ button) and the HUD opens a three-tab deck. It reads
straight through Honey Core's allow-list, so the OpenJarvis key stays on the server.

**System** — `GET /v1/info` (engine, model, active agent), `GET /v1/channels`,
`GET /v1/savings` (calls, tokens, cloud-equivalent spend), the preset ids from
`jarvis init --preset …`, a research field, and shortcuts to the briefing and brain
settings. The presets, for reference:

| Preset | What it wires up |
| --- | --- |
| `morning-digest-mac` | digest + macOS mail/calendar connectors |
| `morning-digest-linux` | digest + Linux connector set |
| `morning-digest-minimal` | digest only, no connectors |
| `deep-research` | research agent + hybrid search + citations |
| `code-assistant` | CodeAct agent + Python sandbox |
| `scheduled-monitor` | continuous monitor on a cron, alerts via a channel |
| `chat-simple` | one model, single-turn chat |

**Agents** — the eight agents OpenJarvis ships, with their modes, what each one does,
how to reach it from the phone, live *registered* markers from `GET /v1/agents`, and
anything currently running:

| Agent | Mode | Reached from Honey |
| --- | --- | --- |
| `morning_digest` | Scheduled | ☀ button · “brief me” · briefing dock |
| `deep_research` | On-demand | “research <topic>” · deck research field |
| `monitor_operative` | Continuous | started on the host · status in the deck |
| `orchestrator` | On-demand | default chat brain when several agents exist |
| `native_react` | On-demand | chat with a tool list attached |
| `operative` | Continuous | managed-agents API on the host |
| `native_openhands` | On-demand | chat with code execution enabled |
| `simple` | On-demand | every ordinary message |

**Skills** — installed skill names from `GET /v1/skills`, plus the documented workflow
verbatim so you can copy it:

```bash
jarvis skill install hermes:arxiv              # Hermes Agent (~150 skills)
jarvis sync hermes --category research         # mirror a category
jarvis skill install openclaw:github           # OpenClaw (~13,700 skills)
jarvis skill install github:owner/repo         # any SKILL.md repo
jarvis optimize skills --policy dspy           # tune against your traces
jarvis bench skills --max-samples 5 --seeds 42 # score before trusting
```

Skills follow the [agentskills.io](https://agentskills.io) open standard and live in
`~/.openjarvis/skills/`. Installing stays on the host — OpenJarvis's own write
endpoints are still placeholders, and Honey won't show a button that lies.

One caveat worth knowing: on 1.0.x, `GET /v1/skills` reports an in-process registry
and stays empty even after `jarvis skill install`. Set
`HONEY_SKILLS=arxiv,grounded-citations` and the deck shows the real set (labelled
*declared*). Details in [`docs/CONNECT.md`](docs/CONNECT.md#skills-for-real).

### Deep research, in the transcript

Say **“research solid-state battery startups”** (or “look into …”). Honey streams
OpenJarvis's `deep_research` agent: `search_call` → `search_result` becomes a live
status line, `synthesis` chunks fill an assistant bubble as they arrive (and are
spoken sentence by sentence when TTS is on), and the final source count signs the
message. `POST /api/research` is proxied as SSE, with a 240 s allowance for the long
haul.

The full mapping — installers, quick start, presets, every endpoint, and what is
deliberately *not* on the phone — lives in [`docs/openjarvis.md`](docs/openjarvis.md).

---

## Native app — APK, Play Store, App Store

[`mobile/`](mobile/README.md) is an Expo shell that wraps your deployed Honey and
gives the web layer the **phone's real speech engines** (`expo-speech-recognition`
for listening, `expo-speech` for replies). That matters: Android WebView and iOS
WKWebView don't support continuous `webkitSpeechRecognition`, so a plain WebView
wrapper would lose the wake word.

```bash
cd mobile
npm install
eas login
eas build -p android --profile preview     # sideloadable APK, ~10 min
eas build -p android --profile production  # .aab for Play
eas build -p ios --profile production      # App Store / TestFlight
```

First launch asks for your Honey URL and verifies `/api/health`; change it later
in Honey → Settings → Data & app → *Change server address*. The bridge maps
web speech to native calls one-for-one, so the HUD code is identical in browser
and app. Full details, store checklists and troubleshooting:
[`mobile/README.md`](mobile/README.md).

---

## Deploy Honey Core to the cloud

### Vercel (app + API)

```bash
npm i -g vercel
vercel                  # preview
vercel --prod           # production
```

`vercel.json` builds the PWA to `web/dist` and routes `/api/*` to `api/index.js`.
Set `HONEY_ACCESS_TOKEN` and `OPENJARVIS_*` in **Project → Settings → Environment
Variables**.

### Render

[`deploy/render.yaml`](deploy/render.yaml) is a blueprint with a generated access
token and blank OpenJarvis fields.

### Any VPS

```bash
docker build -f deploy/honey/Dockerfile -t honey .
docker run -d -p 3000:3000 --env-file .env honey
```

---

## Configure

Copy `.env.example` → `.env`. Everything is optional.

| Variable | Purpose |
| --- | --- |
| `HONEY_ACCESS_TOKEN` | Shared secret; the phone must send it (Settings → Access) |
| `HONEY_WAKE_WORD` | Wake phrase (default `honey`) |
| `OPENJARVIS_URL` / `OPENJARVIS_API_KEY` / `OPENJARVIS_MODEL` | Your brain |
| `HONEY_PROVIDER` / `HONEY_API_KEY` / `HONEY_MODEL` | Hosted provider instead of OpenJarvis |
| `OPENROUTER_API_KEY` (+ `OPENAI_`, `GROQ_`, `ANTHROPIC_`, `GEMINI_API_KEY`) | Aliases for the trio above — the provider is inferred from whichever key is present |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Optional cross-device history |
| `HONEY_CHAT_PER_MINUTE` | Per-IP rate limit (default 40) |

The phone also stores, locally: chosen brain, key, persona address ("sir"), voice,
rate, wake-word preference, notes and memory. Nothing is stored server-side except
optional Supabase history.

---

## How it works

```
web/            React 19 + Vite PWA
  src/App.tsx        state machine: idle → listening → thinking → speaking
  src/lib/speech.ts  wake-word listener (auto-restart) + TTS queue
  src/lib/digest.ts  morning briefing: metadata → audio blob → player
  src/lib/openjarvis.ts  deck endpoints + streaming deep research
  src/lib/agents.ts  the eight agents, presets, skill commands (one source of truth)
  src/lib/native.ts  speech shims that forward to the Expo shell
  src/components/    reactor, transcript, digest player, deck, composer, settings
server/         Honey Core (Node, ESM)
  brain/providers.js  OpenAI-compatible + Anthropic adapters, SSE parsing
  brain/persona.js    the system prompt + local intent detection
  brain/demo.js       offline engine (time, maths, timers, notes, dice)
  routes/chat.js      POST /api/chat → text/event-stream
  routes/jarvis.js    allow-listed tunnel to /v1/*, digest, research
mobile/         Expo shell (iOS/Android) + native voice bridge
api/index.js    Vercel serverless entry
deploy/         Dockerfile, compose stack, Render blueprints, Supabase schema
deploy/openjarvis/presets/  the seven documented preset configs (and scripts/apply-preset.sh)
docs/CONNECT.md     connect OpenJarvis end to end + troubleshooting
docs/openjarvis.md  full OpenJarvis → Honey capability map
scripts/doctor.sh   nine-point health check for the whole chain
```

`POST /api/chat` streams four frame types:

```jsonc
{ "type": "meta",   "brain": { "provider": "openjarvis", "model": "qwen3:8b" } }
{ "type": "delta",  "text": "All systems " }
{ "type": "action", "action": { "type": "timer", "seconds": 300 } }
{ "type": "done",   "text": "All systems nominal." }
```

Other routes: `GET /api/system/config` (capabilities), `GET /api/system/health`,
`POST /api/system/brain/test`, `GET|DELETE /api/system/history`, and the
allow-listed OpenJarvis tunnel `/api/jarvis/*`. Reads: `v1/info`, `v1/models`,
`v1/savings`, `v1/recommended-model`, `v1/channels[/status]`, `v1/skills`,
`v1/agents`, `v1/templates`, `v1/memory[/facts]`, `v1/traces`, `v1/budget`,
`v1/approvals/pending`, `api/digest[/history|/schedule|/audio]`, `health`.
Writes: `POST v1/chat/completions`, `api/digest/generate`, `api/research`.
Everything else — spawning agents, deleting sessions, editing schedules — is refused.

Actions are executed **on the phone** (timers, notes, memory, opening links), so
the HUD stays responsive even with a slow model. If the brain fails, Honey says so
and answers from the offline core rather than showing a dead screen.

Full details: [`docs/architecture.md`](docs/architecture.md).

---

## Voice notes

- Wake-word listening is **Chrome / Edge / Android** (Web Speech API). iOS Safari
  supports dictation via the mic button but is less reliable at continuous
  listening — the app degrades gracefully to tap-to-talk and typing.
- Speech recognition in Chrome is performed by Google's speech service; audio from
  the mic does not go through Honey Core.
- While Honey speaks, the mic pauses to avoid feedback, then re-arms ~0.5s after
  the last sentence.
- `prefers-reduced-motion` disables the reactor animation; the UI stays fully
  usable.

---

## Security

- Nothing is public by default: set `HONEY_ACCESS_TOKEN` before exposing Honey to
  the internet. `/api/health` and `/api/system/config` stay open for probes and
  never contain keys.
- Provider keys are held either on the server (`HONEY_*`) or on the phone; the
  browser relays them only to its own origin.
- The OpenJarvis tunnel is allow-listed (`/v1/models`, `/v1/chat/completions`,
  `/v1/info`, digest, research, health) — it is not an open proxy.
- Per-IP rate limiting on `/api/chat`; request bodies capped at 128 kB.
- Conversation history is local unless you explicitly enable Supabase.

---

## Development

```bash
npm run dev        # Express + Vite middleware on one port (preview-safe)
npm run typecheck  # tsc -p tsconfig.json — the web app, bundler resolution
npm run build      # typecheck, then PWA → web/dist
npm start          # production server
npm test           # 13 backend tests, incl. mock OpenJarvis SSE upstream
cd mobile && npm install && npx tsc --noEmit   # Expo shell typechecks
```

---

## Roadmap

- [x] Native wrapper (Expo) sharing the same API — `mobile/`
- [x] OpenJarvis morning-digest audio playback in the HUD
- [x] Command deck: all 8 agents, skills, channels, savings, presets
- [x] Deep research streamed into the transcript with citations
- [ ] On-device wake-word model (Porcupine/ONNX) for iOS parity
- [ ] Multi-user profiles with per-device tokens

---

Built on [OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Apache-2.0).
Honey is Apache-2.0 too. Not affiliated with Marvel; the reactor is just very cool.
