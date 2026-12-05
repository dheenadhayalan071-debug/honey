# OpenJarvis, in full

Honey is a handset for [OpenJarvis](https://github.com/open-jarvis/OpenJarvis). Everything the
project documents on its README — installers, presets, the eight agents, skills, deep research,
channels, local-first savings — has a home in Honey. This page is the map, plus the honest note
about what is deliberately *not* in the phone.

> Wiring it up for the first time? [`docs/CONNECT.md`](CONNECT.md) is the
> step-by-step guide (hosting, keys, env vars, `npm run doctor`, troubleshooting).

---

## 1. Installing OpenJarvis

The project ships a one-line installer per platform. Run it on the machine that will host your
brain (not on the phone — the phone talks to it over HTTPS).

| Platform | Command |
| --- | --- |
| macOS, Linux, WSL2 | `curl -fsSL https://open-jarvis.github.io/OpenJarvis/install.sh \| bash` |
| Windows (PowerShell) | `irm https://open-jarvis.github.io/OpenJarvis/install.ps1 \| iex` |
| Desktop GUI | grab the `.dmg` / `.exe` / `.deb` / `.rpm` / `.AppImage` from the releases page |

The installers set up `uv`, a virtualenv, Ollama and a starter model — roughly three minutes on a
decent connection. Then:

```bash
jarvis doctor          # checks Python, Ollama, model weights, API keys
jarvis gui             # desktop app (Node 22+ if you run it from a source checkout)
jarvis serve           # headless API on :8000 — this is what Honey talks to
```

Python **≥ 3.11, < 3.14**.

Honey's own deployment recipes are in [`../deploy/openjarvis/README.md`](../deploy/openjarvis/README.md).

---

## 2. Quick start without installing anything locally

```bash
jarvis                                  # interactive shell, sensible defaults
jarvis init --preset morning-digest-linux
jarvis serve --port 8000
```

Preset families:

| Preset | What it wires up |
| --- | --- |
| `morning-digest-mac` | `morning_digest` + macOS calendar/mail connectors |
| `morning-digest-linux` | the same, with the Linux connector set |
| `morning-digest-minimal` | digest only, no connectors — works anywhere |
| `deep-research` | `deep_research` + hybrid search + citation formatting |
| `code-assistant` | `native_openhands` (CodeAct) with a Python sandbox |
| `scheduled-monitor` | `monitor_operative` on a cron, alerts through a channel |
| `chat-simple` | the smallest possible setup: `simple` agent, one model |

Every preset id is listed in Honey's command deck (System → Presets) so you can pick one without
opening a terminal.

`jarvis init --preset …` only works from a source checkout — the PyPI wheel ships without
`configs/`. Honey carries the seven preset files in [`../deploy/openjarvis/presets/`](../deploy/openjarvis/presets)
and includes `scripts/apply-preset.sh`, so either form works without cloning:

```bash
./scripts/apply-preset.sh deep-research                 # → ~/.openjarvis/config.toml (+ .bak)
OPENJARVIS_CONFIG=$PWD/deploy/openjarvis/presets/deep-research.toml jarvis serve
```

Two commands worth knowing before you point Honey at the server:

```bash
jarvis connect gdrive     # authorise Google Drive as a knowledge source
jarvis digest --fresh     # rebuild today's briefing immediately
```

---

## 3. The eight built-in agents

| Agent | Mode | What it does | How you reach it from Honey |
| --- | --- | --- | --- |
| `morning_digest` | Scheduled | Merges mail, calendar, health and news into a scripted, voiced briefing | ☀ button, “brief me”, or the briefing dock |
| `deep_research` | On-demand | Plans searches, reads hits, synthesises an answer with citations | say **“research <topic>”** or use the deck's research field |
| `monitor_operative` | Continuous | Watches a source and reports the moment it changes | started on the host; deck → Agents shows it running |
| `orchestrator` | On-demand | Splits a request across agents and merges the answers | becomes the chat brain when several agents are registered |
| `native_react` | On-demand | ReAct loop: reason → tool → observe → repeat | chat, whenever a tool list is attached |
| `operative` | Continuous | Long-lived worker with state that survives restarts | managed-agents API on the host; deck shows its state |
| `native_openhands` | On-demand | CodeAct — writes and runs Python to work the problem out | chat with code execution enabled |
| `simple` | On-demand | Single-turn chat, no tools, no loop — the fast path | every ordinary message |

The deck's **Agents** tab renders this table with live “registered” markers from
`GET /v1/agents` and an inventory of anything currently running. If the server reports an agent
that Honey's catalogue doesn't know, it still shows up under *Running now* — the catalogue is a
floor, not a ceiling.

Chat routing is OpenJarvis's own: the server picks the agent from its config, and only when the
request carries no tools (or the agent itself has tools) does the agent loop run. Honey sends tools
only when you ask for them, so normal chat stays on `simple`/`orchestrator`.

---

## 4. Skills

Skills are OpenJarvis's way of giving an agent a capability without retraining it. They follow the
[**agentskills.io**](https://agentskills.io) open standard, so a skill is a directory with a
`SKILL.md` — portable across registries.

```bash
jarvis skill install hermes:arxiv              # one skill from Hermes Agent (~150 available)
jarvis sync hermes --category research         # mirror a whole category
jarvis skill install openclaw:github           # import from OpenClaw (~13,700 skills)
jarvis skill install github:owner/repo         # any GitHub repo with a SKILL.md
jarvis skill install                           # browse what is installable
jarvis optimize skills --policy dspy           # tune skill prompts against your own traces
jarvis bench skills --max-samples 5 --seeds 42 # score them before you trust them
```

Skills live in `~/.openjarvis/skills/` as TOML + prompt files.

**In Honey:** the deck's **Skills** tab lists what is installed, shows the workflow above as
copyable commands, and names the three registries.

Two 1.0.x realities, both verified against a real host:

- `GET /v1/skills` lists an **in-process** `SkillRegistry`, not `~/.openjarvis/skills/`, so it
  reports `{"skills": []}` even after a successful `jarvis skill install`. Declare your real set
  with `HONEY_SKILLS=arxiv,grounded-citations`; the deck shows it labelled *declared*. Check the
  host itself with `jarvis skill list`.
- `jarvis bench skills` has its own `--engine/--model` and defaults to Ollama —
  `--engine cloud --model gpt-4o-mini` works on a key-only host. `jarvis optimize skills --policy
  dspy` needs `pip install "openjarvis[learning-dspy]"`.

Installing and removing skills stays on the host — OpenJarvis's own write endpoints are
placeholders (`POST /v1/skills` returns `not_implemented`), and we would rather show you the real
command than a button that pretends.

---

## 5. Deep research

`POST /api/research` streams server-sent events while the `deep_research` agent works:

| Event | Payload |
| --- | --- |
| `search_call` | the query about to hit the hybrid search index |
| `search_result` | `num_hits`, `top_titles` |
| `synthesis` | the answer, in word-window chunks |
| `final_sources` | deduped citation list |
| `done` | `usage` + the canonical source list |

Honey renders all of it: the search trace as a live status line, the synthesis into a normal
assistant bubble as it arrives (and speaks it sentence by sentence when TTS is on), and the source
count as the message signature. Say **“research solid-state battery startups”**, type it, or use
the deck.

Clarifying questions are disabled for the web session upstream, so research never blocks waiting
for terminal input — which is exactly what a phone needs.

One 1.0.x caveat from a live run: with a **cloud** engine the research agent raises
`TypeError: Completions.create() got an unexpected keyword argument 'num_ctx'` before synthesis,
because it sends an Ollama-only parameter. Local engines are fine. Honey turns that frame into a
plain-English explanation rather than surfacing the traceback, and plain chat keeps working.

---

## 6. Channels, telemetry, savings

| Endpoint | Honey uses it for |
| --- | --- |
| `GET /v1/info` | engine / model / active agent — the deck's System tab |
| `GET /v1/channels`, `/v1/channels/status` | which delivery channels the host has configured |
| `GET /v1/savings` | local-first scoreboard: calls, tokens, cloud-equivalent spend |
| `GET /v1/models` | model picker in Settings |
| `GET /v1/agents` | registered agent types + anything running |
| `GET /v1/skills` | installed skill names |
| `GET /v1/templates` | agent templates (read-only mirror) |
| `GET /v1/recommended-model` | surfaced when a model choice fails |

Savings are session-scoped and only meaningful when the host runs local models with
`telemetry.db` enabled; when the numbers are absent the deck says so instead of inventing them.

### What Honey Core proxies

Everything above travels through Honey Core's allow-list (`server/routes/jarvis.js`), so the
OpenJarvis key can stay on the server:

- **GET** — `health`, `v1/info`, `v1/models`, `v1/savings`, `v1/recommended-model`,
  `v1/channels[/status]`, `v1/skills`, `v1/agents`, `v1/templates`, `v1/memory[/facts]`,
  `v1/traces`, `v1/budget`, `v1/approvals/pending`, `api/digest[/history|/schedule|/audio]`
- **POST** — `v1/chat/completions`, `api/digest/generate`, `api/research`

### What is deliberately *not* in the phone

Spawning agents, deleting them, pausing managed agents, editing schedules, and installing skills
are all **host-side** actions. They mutate a long-running brain, they deserve a terminal, and the
OpenJarvis CLI/docs already do them well. Honey is a handset: it reports, it asks, it plays audio,
and it runs the two agent flows that make sense one-thumbed (briefing, research).

---

## 7. Community

- Source & issues: <https://github.com/open-jarvis/OpenJarvis>
- Docs: <https://open-jarvis.github.io/OpenJarvis/>
- Roadmap, newsletter and OpenClaw: linked from the project README
- License: Apache-2.0 (Honey is Apache-2.0 as well)
