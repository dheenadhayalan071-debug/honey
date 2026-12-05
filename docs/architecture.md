# Architecture

## The three parts

```
┌───────────────────────────────────────────────────────────────────────┐
│ PHONE                                                                 │
│                                                                       │
│  React PWA (web/)                                                     │
│  ├─ App.tsx            idle → listening → thinking → speaking         │
│  ├─ lib/speech.ts      SpeechRecognition wake word + TTS queue        │
│  ├─ lib/api.ts         POST /api/chat, SSE reader                     │
│  ├─ lib/digest.ts      morning briefing metadata → mp3 blob           │
│  ├─ lib/native.ts      speech shims → Expo shell (APK/iOS)            │
│  └─ components/        reactor, transcript, digest, composer, panel   │
│                                                                       │
│  localStorage: brain choice, key, persona, notes, memory, log         │
└───────────────────────────────────────────────────────────────────────┘
        ▲ optional: wrapped by mobile/ (Expo) → native STT + TTS
        │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ HTTPS, same origin
┌───────────────────────────────▼───────────────────────────────────────┐
│ HONEY CORE (server/, Node ESM)                                        │
│                                                                       │
│  routes/chat.js     POST /api/chat   → text/event-stream              │
│  routes/system.js   config, health, brain test, history               │
│  routes/jarvis.js   allow-listed tunnel → OpenJarvis                  │
│  brain/persona.js   system prompt + local intent detection            │
│  brain/demo.js      offline engine                                    │
│  brain/providers.js OpenAI-compatible + Anthropic adapters           │
│  store.js           optional Supabase history                         │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ Bearer token
┌───────────────────────────────▼───────────────────────────────────────┐
│ OPENJARVIS (external)                                                 │
│  FastAPI, OpenAI-compatible: /v1/chat/completions, /v1/models,        │
│  /health, /api/digest, /api/research, approvals …                     │
│  Engines: cloud (OpenAI-compatible), ollama, vllm, llamacpp, sglang   │
└───────────────────────────────────────────────────────────────────────┘
```

Honey Core exists so the phone never holds a cloud credential it doesn't need to,
so provider differences are normalised in one place, and so the app keeps working
when the network or the brain fails.

## Request lifecycle

1. **Wake.** `VoiceLink` runs a continuous recogniser. The interim transcript is
   scanned for the wake word. When it appears, Honey chimes and opens a 9-second
   command window. The next final transcript becomes the command (the wake word is
   stripped if present). A tap on the reactor skips straight to dictation.
2. **Send.** `App.send()` appends the user message and a pending assistant bubble,
   pauses the microphone, and `POST`s the last 16 turns plus runtime context
   (address, local time, timezone, device, network, battery, notes, memory).
3. **Local intents.** The server independently detects timers and notes, so those
   actions work with **any** brain — including ones that don't call tools.
4. **Stream.** Frames arrive as SSE: `meta`, `delta`s, `action`s, `done`. The
   phone paints tokens immediately and pushes complete sentences into the TTS
   queue, so speech starts before the model finishes.
5. **Fallback.** If the provider errors, the server emits `error` and continues
   with a local answer marked *"from the offline core"*. The screen is never empty.
6. **Persist.** The phone saves history locally; the server optionally mirrors to
   Supabase when `SUPABASE_URL` is configured.

## Morning briefing

The digest is the one OpenJarvis feature with a real media artifact, so it gets a
first-class HUD surface instead of chat bubbles.

```
tap ☀ / "honey, morning briefing"
        │
        ├─ GET  /api/jarvis/api/digest          latest artifact (text, audio_available)
        │      └─ 404 → POST …/generate → GET again   (agent run; 240s proxy timeout)
        ├─ GET  /api/jarvis/api/digest/audio    mp3 bytes, streamed through Core
        │      └─ blob → object URL → <audio> in the HUD
        └─ transcript message with the digest text
```

Design choices:

- **Blob, not `<audio src="/api/…">`.** Audio needs the `Authorization` and
  `X-OpenJarvis-*` headers, which a media element can't send. Fetching a blob also
  keeps the OpenJarvis key server-side when the brain is configured via env.
- **Intent is local.** `isBriefingIntent()` matches "briefing/digest" phrases on the
  phone, so summoning a briefing costs no tokens and works while the brain is cold.
- **Progress honesty.** Generation runs the whole `morning_digest` agent; the bar
  shows elapsed seconds and explains the first run of the day is slow.
- **Graceful degradation.** No audio → text in the transcript plus one-tap TTS.
  No OpenJarvis → the bar says exactly which setting is missing.
- **Audio ducks the mic.** Wake-word listening pauses for the whole playback and
  re-arms 0.7s after pause/end, mirroring the TTS behaviour.

## Choosing the brain

Resolution order is phone → server env → offline core, and it is deliberately
forgiving:

```
phone's saved brain (Settings)          provider !== ''  → use it
        │ empty ("auto")
        ▼
server env  OPENJARVIS_URL              → provider auto-set to "openjarvis",
        │                                 model from OPENJARVIS_MODEL, else
        │                                 /v1/models → /v1/info → provider default
        │ unset
        ▼
offline core (demo)                     always available, never a dead screen
```

Two details earned from wiring this against a real OpenJarvis 1.0.4 host:

- **`/v1/models` can be empty.** A cloud-engine deployment is bound to a model
  but does not enumerate it, so `detectModel()` falls through to `/v1/info`.
  Without that, every call failed with *"reports no models"* even though chat
  worked when the model was pinned by hand.
- **Base URLs arrive without `/v1`.** People paste `https://jarvis.example.com`;
  `withApiPrefix()` appends `/v1` once, so the API call never lands on the web UI
  (which answers with HTML and produced `Unexpected token '<'`).

## Command deck (agents, skills, telemetry)

The deck is one sheet with three tabs, mounted from `web/src/components/Deck.tsx`.
It is intentionally **read-mostly**: it reflects the host rather than driving it.

```
open deck (brain chip / ▦)
        │
        ├─ GET /api/jarvis/v1/info          engine · model · active agent
        ├─ GET /api/jarvis/v1/channels      delivery channels configured
        ├─ GET /api/jarvis/v1/savings       calls · tokens · cloud-equivalent spend
        ├─ GET /api/jarvis/v1/agents        registered types + running instances
        └─ GET /api/jarvis/v1/skills        installed skill names
```

Design choices:

- **Catalogue is local, truth is remote.** `web/src/lib/agents.ts` carries the eight
  built-in agents, the preset ids and the skills workflow, so the deck is useful
  before a brain is linked (it shows what *would* be available). Live markers come
  from `/v1/agents`; anything the server reports that the catalogue doesn't know is
  still listed under *Running now*.
- **Method-aware allow-list.** `server/routes/jarvis.js` checks reads and writes
  separately: GET is a broad read-only list, POST is exactly
  `v1/chat/completions`, `api/digest/generate`, `api/research`. Attempting to POST
  an agent or DELETE a session returns 404 from Honey Core without the request ever
  leaving the box.
- **No fake buttons.** OpenJarvis's `POST /v1/skills` is a placeholder upstream, so
  the deck shows the real `jarvis skill install …` commands instead of a switch that
  would fail.
- **Same auth model as chat.** The deck sends the phone's `X-Honey-Token` and, when
  the phone owns the credentials, relays `X-OpenJarvis-Url` / `-Key` per request.
  Server-owned credentials never reach the browser.

## Deep research

`POST /api/research` is the only long-lived stream besides chat, and the only place
the HUD shows an agent thinking out loud.

```
"research <topic>"  (extractResearchQuery, matched on the phone)
        │
        ├─ POST /api/jarvis/api/research  { query }        SSE, 240s allowance
        │     search_call    → live status line ("searching the knowledge store…")
        │     search_result  → "6 sources · A · B · C"
        │     synthesis      → assistant bubble, spoken sentence by sentence
        │     final_sources  → source count signs the message
        │     done           → stream closes, mic re-arms
        └─ aborting (new send / stop) cancels the upstream request
```

The status line is a `system` message that is rewritten in place, so the transcript
reads like a trace without filling the screen with frames. If the brain is missing,
the system message says so and the composer stays usable.

## Native shell (mobile/)

A thin Expo wrapper is enough — except for speech. Android WebView has no
`webkitSpeechRecognition`, and iOS WKWebView's continuous listening is unreliable,
which would kill the wake word. So the shell bridges speech to the OS:

```
WebView page                native bridge (mobile/src/bridge.ts)
  window.__honeyNative  ◄──  injectJavaScript({type:'stt:result'|'tts:done'…})
  lib/native.ts shims         │
   ├─ SpeechRecognition  ────► stt:start / stop / abort → expo-speech-recognition
   ├─ speechSynthesis    ────► tts:speak / cancel     → expo-speech
   └─ navigator.vibrate  ────► haptic                 → expo-haptics
```

Because the shims implement the same objects the browser provides, `VoiceLink`
and `Speaker` run untouched in both environments. Messages are plain JSON with a
`channel: "honey"` guard, and the web side defines its receiver in
`injectedJavaScriptBeforeContentLoaded` so no early event is lost.

Other shell rules: external links open in the system browser, Android back walks
WebView history, backgrounding aborts recognition and stops speech, and the
server URL is stored in AsyncStorage (changeable from Honey settings).

## Why SSE and not WebSockets

One-shot request/response streams survive serverless platforms, proxies and phone
sleep cycles better than sockets, need no reconnect logic, and are trivial to
proxy. Timers and notes are client actions, so there is no need for server push.

## Voice design

| Concern | Decision |
| --- | --- |
| Accidental self-triggering | Mic pauses for the whole spoken reply, re-arms ~0.5s later |
| Losing recognition on `onend` | Auto-restart with a short backoff, reset after each command |
| Duplicate commands | Transcripts are de-duplicated by normalised text |
| Latency | Keyword detected on interim results, not finals |
| iOS | Mic button uses one-shot dictation; text always available |
| Wake word naming | `HONEY_WAKE_WORD` (server) + persona; default `honey` |

## Failure modes and what the user sees

| Failure | Behaviour |
| --- | --- |
| Brain 401/403 | “rejected the key. Check it in Settings.” + local answer |
| Brain timeout (90s) | Error frame + local answer |
| Honey Core down | Composer stays usable; error message appears as a system line |
| No mic permission | Toast, wake word disarms, typing continues |
| Offline | App shell is cached by the service worker; demo brain still answers |
| Rate limited | 429 with a plain-English message |

## State machine

```
idle ──tap/mic──▶ listening ──final transcript──▶ thinking ──first token──▶ speaking
  ▲                   │                              │                        │
  └──stop/interrupt───┘                              └────error → error ──────┘
```

`speaking` ends when the TTS queue drains; if a wake word is armed, the mic re-arms
automatically.

## Extending

- **New provider:** add a spec to `PROVIDERS` in `server/brain/providers.js`
  (OpenAI-compatible needs only a base URL) or a custom stream parser.
- **New action:** add a variant to `Action` in `web/src/lib/types.ts`, handle it in
  `App.runAction`. The server can emit it from anywhere.
- **New OpenJarvis endpoint:** add a regex to `ALLOWED` in `server/routes/jarvis.js`.
- **New persona:** edit `systemPrompt()` in `server/brain/persona.js`.
