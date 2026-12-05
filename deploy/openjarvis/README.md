# Hosting the brain: OpenJarvis in the cloud

Honey is the handset interface. OpenJarvis is the intelligence — a FastAPI server
exposing an OpenAI-compatible `/v1/chat/completions`. You can host it three ways.
Pick one, then point Honey at it.

Whatever you choose, you end up with two values:

| Value | Example | Where it appears |
| --- | --- | --- |
| **API root** | `https://my-jarvis.onrender.com` | Honey → Settings → Endpoint |
| **API key** | `5f2c…` (64 hex chars) | Honey → Settings → API key |

---

## Option A — Render (no GPU, 10 minutes)

Best if you want a cloud brain today and don't own a GPU.

1. Fork [`open-jarvis/OpenJarvis`](https://github.com/open-jarvis/OpenJarvis) to your own GitHub account.
2. Open the blueprint flow:
   `https://dashboard.render.com/blueprint/new?repo=https://github.com/<you>/OpenJarvis`
3. Render reads the repo's `render.yaml`. When prompted, paste an `OPENAI_API_KEY`
   (the blueprint pins the `cloud` engine with `gpt-4o-mini`).
4. Apply. Wait for `https://<service>.onrender.com/health` to return
   `{"status":"ok"}`.
5. In the Render dashboard open the service → **Environment** → copy the generated
   `OPENJARVIS_API_KEY`.
6. Put the URL and key into Honey.

Verify from your laptop:

```bash
curl -s https://my-jarvis.onrender.com/health
curl -s https://my-jarvis.onrender.com/v1/models \
  -H "Authorization: Bearer $OPENJARVIS_API_KEY"
```

> **Free plan caveat:** Render's free instances have an ephemeral disk and sleep
> when idle. Config, connector tokens and memory under
> `/home/openjarvis/.openjarvis` are lost on restart, and the first request after
> a sleep can take ~30s. For permanent personal-assistant state, upgrade the plan
> and attach a disk at `/home/openjarvis/.openjarvis`.

---

## Option B — your own box (Docker + Ollama, fully private)

Best if you have a spare machine, a mini-PC, or a GPU VPS. Nothing leaves your network.

```bash
git clone https://github.com/<you>/honey.git
cd honey/deploy

export OPENJARVIS_API_KEY="$(openssl rand -hex 32)"
export HONEY_ACCESS_TOKEN="$(openssl rand -hex 24)"
docker compose up -d --build

# first run: pull a chat model into Ollama
docker compose exec ollama ollama pull qwen3:8b

curl -s localhost:3000/api/health
```

Then open `http://<server-ip>:3000` on your phone and paste `HONEY_ACCESS_TOKEN`
into Settings → Access. Honey Core already knows how to reach OpenJarvis
(`OPENJARVIS_URL=http://openjarvis:8000`), so the phone never handles the
OpenJarvis key at all.

For HTTPS, use the commented `caddy` service in `docker-compose.yml` and a
`Caddyfile` like:

```
{$DOMAIN} {
  reverse_proxy honey:3000
}
```

---

## Option C — laptop + tunnel (privacy, zero cloud)

Run OpenJarvis locally and expose it through a tunnel. It sleeps when your laptop
does — which is often exactly what you want.

```bash
# terminal 1 — brain
git clone https://github.com/open-jarvis/OpenJarvis.git && cd OpenJarvis
export OPENJARVIS_API_KEY="$(openssl rand -hex 32)"
uv sync --extra server
uv run jarvis serve --host 0.0.0.0 --port 8000

# terminal 2 — tunnel (pick one)
cloudflared tunnel --url http://localhost:8000
# or: ngrok http 8000
# or (phone on the same Wi-Fi): skip the tunnel and use http://<laptop-ip>:8000
```

Copy the tunnel's `https://…trycloudflare.com` URL and the key into Honey.

> Browsers require **HTTPS** for the microphone except on `localhost`. If you want
> voice on the phone, terminate TLS in front of Honey Core (Caddy, Cloudflare,
> Render, Vercel) — or run the whole Honey stack behind your tunnel too.

---

## Wiring it into Honey

You have two equivalent options:

**1. From the phone (fastest, works with any hosted Honey)**

Honey → ⚙ → Brain → **OpenJarvis** → paste endpoint + key → **Test link**.
The key is stored on the phone and relayed per request through Honey Core.

**2. On the server (recommended for a locked-down deployment)**

```bash
OPENJARVIS_URL=https://my-jarvis.onrender.com
OPENJARVIS_API_KEY=…
HONEY_ACCESS_TOKEN=…
```

With `OPENJARVIS_*` set on the server, the phone only needs
`HONEY_ACCESS_TOKEN`; choose **Server default** in Honey's brain list. The
OpenJarvis key never reaches the browser, and all devices share one brain.

---

## Model selection

Honey asks OpenJarvis for `/v1/models` and uses the first chat-capable model, then
caches the choice. To pin one:

- on the phone: Settings → Brain → Model (`qwen3:8b`, `gpt-4o-mini`, …)
- on the server: `OPENJARVIS_MODEL=qwen3:8b`

`OPENJARVIS_AGENT=orchestrator` forwards agent selection for non-streaming calls;
streaming chat uses the engine directly.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Test link` says *"rejected the key"* | The key on Honey doesn't match `OPENJARVIS_API_KEY`. Regenerate and re-copy. |
| *"didn't recognise that model"* | Model name isn't present on the server; clear the Model field to auto-detect. |
| Connection hangs on Render | Free instance cold start; wait ~30s and retry. |
| *"Could not reach OpenJarvis"* | The URL must be the **API root**, not `/v1`. Honey appends `/v1/…` itself. |
| Microphone never works | The page must be HTTPS (or localhost). Check browser mic permission. |
