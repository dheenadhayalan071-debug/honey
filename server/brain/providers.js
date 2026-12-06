/**
 * Brain adapters — one tiny interface over every LLM we support.
 *
 * All of them speak OpenAI-style chat completions except Anthropic, which gets
 * its own translation layer. OpenJarvis is first-class: it exposes an
 * OpenAI-compatible `/v1/chat/completions`, so pointing Honey at your own
 * OpenJarvis core is just a base URL and a bearer token.
 */
import { config } from '../config.js';

export const PROVIDERS = {
  demo: {
    label: 'Honey Core (offline)',
    kind: 'demo',
    hint: 'No key needed. Time, maths, notes, timers, banter.',
  },
  openjarvis: {
    label: 'OpenJarvis',
    kind: 'openai',
    needsUrl: true,
    defaultUrl: config.openjarvis.url,
    hint: 'Your own cloud-hosted OpenJarvis API. Model auto-detected.',
  },
  openai: {
    label: 'OpenAI',
    kind: 'openai',
    defaultUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    hint: 'Platform key, sk-…',
  },
  groq: {
    label: 'Groq',
    kind: 'openai',
    defaultUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    hint: 'Fast and cheap. gsk_… key.',
  },
  openrouter: {
    label: 'OpenRouter',
    kind: 'openai',
    defaultUrl: 'https://openrouter.ai/api/v1',
    // No pinned default: a blank model ranks OpenRouter's catalogue and answers
    // on the strongest chat model the key can actually reach. Pinning a 2024
    // mini model here would quietly cap the whole product.
    defaultModel: '',
    hint: 'One key, most models. sk-or-…',
  },
  gemini: {
    label: 'Google Gemini',
    kind: 'openai',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.0-flash',
    hint: 'Free tier available.',
  },
  anthropic: {
    label: 'Anthropic',
    kind: 'anthropic',
    defaultUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    hint: 'sk-ant-… key.',
  },
  ollama: {
    label: 'Ollama (local)',
    kind: 'openai',
    defaultUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.2',
    needsUrl: true,
    hint: 'Only reachable if Honey Core can see your machine.',
  },
  custom: {
    label: 'Custom endpoint',
    kind: 'openai',
    needsUrl: true,
    hint: 'Any OpenAI-compatible /chat/completions.',
  },
};

function trimUrl(url = '') {
  return url.trim().replace(/\/+$/, '');
}

/**
 * OpenAI-compatible servers expect the API prefix in the base URL ("…/v1").
 * People paste the bare host (`https://jarvis.example.com`), so add it when the
 * path doesn't already carry a version segment.
 */
export function withApiPrefix(url = '') {
  const trimmed = trimUrl(url);
  if (!trimmed) return '';
  const path = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  if (/\/v\d+[a-z]*\b/i.test(path) || /\/openai$/i.test(path)) return trimmed;
  return `${trimmed}/v1`;
}

/** Pick the brain for this request: phone-supplied > server env > demo. */
export function resolveBrain(body = {}) {
  const supplied = body.brain || {};
  const provider = (supplied.provider || config.brain.provider || 'demo').toLowerCase();
  const spec = PROVIDERS[provider];

  if (!spec || provider === 'demo') return { provider: 'demo', kind: 'demo', label: 'Honey Core', source: 'demo' };

  const fromClient = Boolean(supplied.provider);
  const baseUrl = trimUrl(
    supplied.baseUrl ||
      (provider === 'openjarvis' ? config.openjarvis.url : '') ||
      (!fromClient ? config.brain.baseUrl : '') ||
      spec.defaultUrl ||
      '',
  );
  const apiKey =
    supplied.apiKey ||
    (provider === 'openjarvis' ? config.openjarvis.apiKey : '') ||
    (!fromClient ? config.brain.apiKey : '') ||
    '';
  const model =
    supplied.model ||
    (provider === 'openjarvis' ? config.openjarvis.model : '') ||
    (!fromClient ? config.brain.model : '') ||
    spec.defaultModel ||
    '';

  return {
    provider,
    kind: spec.kind,
    label: spec.label,
    baseUrl: spec.kind === 'openai' ? withApiPrefix(baseUrl) : baseUrl,
    apiKey,
    model,
    temperature: Number.isFinite(supplied.temperature) ? supplied.temperature : config.brain.temperature,
    source: fromClient ? 'phone' : 'server',
    agent: provider === 'openjarvis' ? config.openjarvis.agent : '',
  };
}

class BrainError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.code = code;
    this.status = status;
    this.expose = true;
  }
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|::1|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

/** Optional SSRF guard for public deployments (HONEY_STRICT_URLS=1). */
function assertReachable(url) {
  if (!config.strictUrls) return;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    throw new BrainError('bad_url', 'That endpoint is not a valid URL.', 400);
  }
  if (PRIVATE_HOST.test(host) || /\.(local|internal|lan)$/i.test(host)) {
    throw new BrainError(
      'blocked',
      'That endpoint is private and blocked on this deployment. Unset HONEY_STRICT_URLS to allow LAN addresses.',
      400,
    );
  }
}

function friendlyStatus(status, provider) {
  if (status === 401 || status === 403) return `${provider} rejected the key. Check it in Settings.`;
  if (status === 404) return `${provider} didn't recognise that model or endpoint.`;
  if (status === 429) return `${provider} is rate-limiting me. Give it a moment.`;
  if (status >= 500) return `${provider} is having a bad day (${status}).`;
  return `${provider} returned ${status}.`;
}

async function upstreamError(res, provider) {
  let detail = '';
  try {
    const text = await res.text();
    detail = text.slice(0, 300);
  } catch {
    /* noop */
  }
  const error = new BrainError('upstream', friendlyStatus(res.status, provider), 502);
  error.detail = detail;
  return error;
}

const modelCache = new Map();

async function detectModel(brain, signal) {
  if (brain.model && brain.model !== 'auto') return brain.model;
  const key = brain.baseUrl;
  const cached = modelCache.get(key);
  if (cached && Date.now() - cached.at < 300_000) return cached.model;

  const authHeaders = brain.apiKey ? { Authorization: `Bearer ${brain.apiKey}` } : {};

  const res = await fetch(`${brain.baseUrl}/models`, { headers: authHeaders, signal });
  if (!res.ok) throw await upstreamError(res, brain.label);
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : [];
  let model = pickBestModel(list);

  // Some servers (OpenJarvis with a cloud engine, vLLM proxies) advertise an
  // empty model list while still being bound to a model. Ask /v1/info before
  // giving up — the deployed model name is right there.
  if (!model) {
    try {
      const infoRes = await fetch(`${brain.baseUrl}/info`, { headers: authHeaders, signal });
      if (infoRes.ok) {
        const info = await infoRes.json();
        if (typeof info?.model === 'string' && info.model) model = info.model;
      }
    } catch {
      /* fall through to the provider default */
    }
  }

  if (!model) model = PROVIDERS[brain.provider]?.defaultModel;
  if (!model) {
    throw new BrainError(
      'no_model',
      `${brain.label} reports no models. Start its engine (or set a model in Settings).`,
      503,
    );
  }
  modelCache.set(key, { model, at: Date.now() });
  return model;
}

/* ------------------------------------------------------------------ models */

/**
 * Rank models by capability so `model: "auto"` picks the *best* one instead of
 * whichever happened to be listed first. The weights are heuristics from public
 * benchmark families, not benchmarks: they only need to order the models a
 * single host offers, and they never override an explicitly requested model or
 * OPENJARVIS_MODEL.
 */
const MODEL_FAMILIES = [
  // Anthropic
  [/claude.*opus/, 97],
  [/claude.*sonnet/, 93],
  [/claude.*haiku/, 66],
  // OpenAI
  [/\bgpt[-_. ]?5(?:\.\d)?[-_. ]?mini/, 74],
  [/\bgpt[-_. ]?5(?:\.\d)?/, 95],
  [/\bgpt[-_. ]?4\.1[-_. ]?mini/, 66],
  [/\bgpt[-_. ]?4\.1\b/, 89],
  [/\bo[34](?:[-_. ]|$)/, 90],
  [/\bgpt[-_. ]?4o[-_. ]?mini/, 58],
  [/\bgpt[-_. ]?4o/, 80],
  [/\bgpt[-_. ]?4(?:[-_. ]|$)/, 70],
  [/\bgpt[-_. ]?oss/, 74],
  // Google
  [/gemini[-_. ]?3.*pro/, 94],
  [/gemini.*pro/, 88],
  [/gemini.*flash/, 70],
  [/gemini/, 58],
  // xAI and friends
  [/grok[-_. ]?4/, 92],
  [/grok/, 80],
  [/deepseek.*(r1|v3|chat)/, 86],
  [/deepseek/, 70],
  [/qwen.*(235b|480b|max|coder-plus)/, 90],
  [/qwen.*(72b|110b)/, 84],
  [/qwen.*(32b|30b)/, 76],
  [/qwen.*(14b|9b|8b|7b)/, 58],
  [/qwen.*(4b|3b|2b|1\.5b|0\.5b)/, 42],
  [/kimi.*k2/, 84],
  [/glm[-_. ]?4/, 82],
  [/minimax/, 70],
  [/llama.*4.*(maverick|scout)/, 78],
  [/llama.*(405b|70b)/, 78],
  [/llama.*(13b|8b)/, 52],
  [/llama.*(3b|1b)/, 36],
  [/mixtral.*8x22/, 74],
  [/mistral.*large/, 76],
  [/mistral.*(small|medium)/, 56],
  [/gemma.*(27b|12b)/, 60],
  [/gemma/, 44],
  [/nova.*(pro|premier)/, 74],
  [/command[-_. ]?[ar]/, 70],
  [/phi/, 44],
];

/** Anything that cannot hold a conversation should never be selected. */
const NON_CHAT =
  /embed|bge[-_]|e5[-_]|whisper|\btts\b|\baudio\b|rerank|paraphrase|clip|stable-diffusion|diffusion|guard|moderation|safety|\bimage\b|\bvideo\b|sdxl|\bflux\b|nano-banana/i;

export function scoreModel(id = '') {
  const name = String(id).toLowerCase();
  if (!name) return -Infinity;
  if (NON_CHAT.test(name)) return -Infinity;

  let score = 45; // unknown but plausible: better than nothing, worse than a known family
  for (const [pattern, weight] of MODEL_FAMILIES) {
    if (pattern.test(name) && weight > score) score = weight;
  }

  const params = name.match(/(\d+(?:\.\d+)?)\s*b\b/);
  if (params) score += Math.min(6, Math.log10(Math.max(1, Number(params[1]))) * 2);
  if (/mini|nano|tiny|small|lite/.test(name)) score -= 6;

  // Auto-selection should land on the strongest model a normal budget can run,
  // not the priciest line item on the invoice. Opus / ultra / preview builds stay
  // selectable by name — they just have to be chosen on purpose.
  if (/opus|ultra|preview|experimental/.test(name)) score -= 6;

  // This is a voice assistant: a model that thinks for 40 seconds before its
  // first word is a broken assistant, however clever the answer. Reasoning
  // models (o-series, gpt-5 non-mini, r1, *-thinking) are opt-in by name.
  if (/reasoning|thinking|-r1\b|deepseek-r1/.test(name)) score -= 8;
  if (/(^|\/)o[134](-|\b)|(^|\/)gpt[-_. ]?5(?![-_. ]?mini)/.test(name)) score -= 8;

  // Variant suffixes fragment one model across many ids: prefer the base id, and
  // prefer the paid (steadier, no rate-limit queue) entry over `:free`.
  if (/:(?:free|extended|online|thinking-max)$/.test(name)) score -= 2;

  if (/latest/.test(name)) score += 0.5;
  return score;
}

/**
 * OpenRouter asks every caller to identify itself. Keeping this in one place
 * means the test button, model discovery and streaming all look like the same
 * app to the router.
 */
export function attributionHeaders(brain = {}) {
  if (brain.provider !== 'openrouter') return {};
  return { 'HTTP-Referer': 'https://honey-pi-nine.vercel.app', 'X-Title': 'Honey' };
}

/** Best conversational model from a `/v1/models` list, or null if none usable. */
export function pickBestModel(models = []) {
  const usable = models
    .map((entry) => (typeof entry === 'string' ? entry : entry?.id))
    .filter((id) => typeof id === 'string' && id.length > 0)
    .map((id) => ({ id, score: scoreModel(id) }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return usable[0]?.id || null;
}

/** Yield parsed JSON payloads from a text/event-stream response. */
export async function* sseEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of chunk.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            yield JSON.parse(payload);
          } catch {
            /* ignore keep-alives and malformed frames */
          }
        }
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}

function normaliseMessages(messages = []) {
  return messages
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: ['system', 'assistant', 'tool'].includes(m.role) ? m.role : 'user',
      content: m.content,
    }));
}

/**
 * Stream a completion. Calls onDelta(text) for each token and resolves with
 * the full text + metadata. Throwing triggers the caller's fallback path.
 */
export async function streamChat({ brain, messages, signal, onDelta, onThought }) {
  const clean = normaliseMessages(messages);
  if (!clean.length) throw new BrainError('empty', 'No messages to send.', 400);

  assertReachable(brain.baseUrl);

  if (brain.kind === 'anthropic') return streamAnthropic({ brain, messages: clean, signal, onDelta });

  const model = await detectModel(brain, signal);
  const url = `${brain.baseUrl}/chat/completions`;

  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(brain.apiKey ? { Authorization: `Bearer ${brain.apiKey}` } : {}),
      ...attributionHeaders(brain),
    },
    body: JSON.stringify({
      model,
      messages: clean,
      temperature: brain.temperature,
      // Reasoning-capable models spend part of this budget thinking; 700 was
      // enough for a chat model and not for anything that reasons first.
      max_tokens: 1500,
      stream: true,
    }),
  });

  if (!res.ok) throw await upstreamError(res, brain.label);

  let text = '';
  let finishReason = null;
  let frames = 0;
  let sample = '';
  for await (const event of sseEvents(res)) {
    frames += 1;
    if (sample.length < 400) sample += `${JSON.stringify(event).slice(0, 160)} `;
    if (event.error) {
      const detail = event.error.message || JSON.stringify(event.error);
      throw new BrainError('upstream', `${brain.label}: ${detail}`, 502);
    }
    const choice = event.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (delta.reasoning_content && onThought) onThought(delta.reasoning_content);
    if (delta.content) {
      text += delta.content;
      onDelta(delta.content);
    }
  }

  if (text.trim()) return { text, model, provider: brain.provider };

  // A 200 with no text is the most confusing failure there is ("the brain
  // returned an empty answer"). Try once without streaming — some upstreams
  // only fill `content` on the non-streaming path — and if that is empty too,
  // say exactly what came back instead of shrugging.
  const retry = await completeOnce({ brain, model, messages: clean, signal });
  if (retry.text.trim()) {
    onDelta(retry.text);
    return { text: retry.text, model, provider: brain.provider, retried: true };
  }

  throw new BrainError(
    'empty',
    `${brain.label} answered ${model} with no text (${frames} stream frames, finish_reason: ${
      finishReason || 'none'
    }). Next frames: ${sample.trim().slice(0, 260) || 'none'}`,
    502,
  );
}

/**
 * One non-streaming completion. Used as the fallback when a stream produces no
 * content, and by the diagnostics probe.
 */
export async function completeOnce({ brain, model, messages, signal, maxTokens = 400 }) {
  const res = await fetch(`${brain.baseUrl}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(brain.apiKey ? { Authorization: `Bearer ${brain.apiKey}` } : {}),
      ...attributionHeaders(brain),
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: brain.temperature,
      max_tokens: maxTokens,
      stream: false,
    }),
  });
  if (!res.ok) throw await upstreamError(res, brain.label);
  const data = await res.json().catch(() => ({}));
  const text = data?.choices?.[0]?.message?.content || '';
  return {
    text: typeof text === 'string' ? text : '',
    model: data?.model || model,
    finishReason: data?.choices?.[0]?.finish_reason || null,
    usage: data?.usage || null,
  };
}

async function streamAnthropic({ brain, messages, signal, onDelta }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const turns = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  const res = await fetch(`${trimUrl(brain.baseUrl)}/v1/messages`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': brain.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: brain.model || PROVIDERS.anthropic.defaultModel,
      system,
      messages: turns,
      max_tokens: 700,
      temperature: brain.temperature,
      stream: true,
    }),
  });

  if (!res.ok) throw await upstreamError(res, brain.label);

  let text = '';
  for await (const event of sseEvents(res)) {
    if (event.type === 'content_block_delta' && event.delta?.text) {
      text += event.delta.text;
      onDelta(event.delta.text);
    }
    if (event.type === 'error') throw new BrainError('upstream', event.error?.message || 'Anthropic error', 502);
  }
  return { text, model: brain.model, provider: brain.provider };
}

/** Validate a brain configuration without sending a full conversation. */
/**
 * "Is it a bug, or how do I link it?" — answered with evidence rather than a
 * shrug. Four probes in order: catalogue, key/credits (OpenRouter), a plain
 * completion, and the stream the app actually uses. Each step carries the raw
 * upstream answer, so a failure names its own cause.
 */
export async function diagnoseBrain(brain) {
  const started = Date.now();
  const steps = [];
  const add = (name, ok, detail) => steps.push({ name, ok: Boolean(ok), detail: String(detail || '').slice(0, 320) });

  if (!brain || brain.kind === 'demo') {
    return { ok: true, provider: 'demo', model: null, ms: 0, steps: [{ name: 'brain', ok: true, detail: 'Offline core — no key involved.' }] };
  }

  const auth = brain.apiKey ? { Authorization: `Bearer ${brain.apiKey}` } : {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const signal = controller.signal;
  let model = brain.model && brain.model !== 'auto' ? brain.model : '';

  try {
    add('endpoint', true, brain.baseUrl);

    try {
      const res = await fetch(`${brain.baseUrl}/models`, { headers: { ...auth, ...attributionHeaders(brain) }, signal });
      const data = await res.json().catch(() => ({}));
      const ids = Array.isArray(data?.data) ? data.data.map((entry) => entry?.id).filter(Boolean) : [];
      const best = pickBestModel(ids);
      add('catalogue', res.ok, res.ok ? `${ids.length} models · would pick ${best || 'nothing usable'}` : `HTTP ${res.status}`);
      if (!model) model = best || PROVIDERS[brain.provider]?.defaultModel || '';
    } catch (error) {
      add('catalogue', false, error.message);
    }

    if (brain.provider === 'openrouter') {
      try {
        const res = await fetch(`${brain.baseUrl}/key`, { headers: auth, signal });
        const data = await res.json().catch(() => ({}));
        const info = data?.data || {};
        add(
          'credits',
          res.ok,
          res.ok
            ? `limit ${info.limit ?? 'unset'} · used ${info.usage ?? 0} · free tier ${info.is_free_tier ?? '?'}`
            : `HTTP ${res.status} — key rejected`,
        );
      } catch (error) {
        add('credits', false, error.message);
      }
    }

    if (!model) {
      add('model', false, 'No model could be resolved — set one in Settings.');
    } else {
      add('model', true, model);
      try {
        const out = await completeOnce({
          brain,
          model,
          messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
          signal,
          maxTokens: 64,
        });
        add(
          'completion',
          out.text.trim(),
          out.text.trim() ? `"${out.text.trim().slice(0, 40)}" · finish ${out.finishReason}` : `empty body · finish ${out.finishReason}`,
        );
      } catch (error) {
        add('completion', false, error.message);
      }

      try {
        const out = await streamChat({
          brain: { ...brain, model },
          messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
          signal,
          onDelta: () => {},
          onThought: () => {},
        });
        add('stream', out.text.trim(), `${out.text.trim().length} chars${out.retried ? ' · via non-stream fallback' : ''}`);
      } catch (error) {
        add('stream', false, error.message);
      }
    }
  } finally {
    clearTimeout(timer);
  }

  return {
    ok: steps.every((step) => step.ok),
    provider: brain.provider,
    model: model || null,
    ms: Date.now() - started,
    steps,
  };
}

export async function testBrain(brain) {
  const started = Date.now();
  if (brain.kind === 'demo') return { ok: true, brain: 'demo', detail: 'Offline core ready.', latencyMs: 0 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    if (!brain.baseUrl) throw new BrainError('no_url', 'That provider needs a base URL.', 400);
    assertReachable(brain.baseUrl);

    if (brain.kind === 'anthropic') {
      const res = await fetch(`${trimUrl(brain.baseUrl)}/v1/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': brain.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: brain.model || PROVIDERS.anthropic.defaultModel,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });
      if (!res.ok) throw await upstreamError(res, brain.label);
      return {
        ok: true,
        provider: 'anthropic',
        model: brain.model || PROVIDERS.anthropic.defaultModel,
        detail: 'Linked.',
        latencyMs: Date.now() - started,
      };
    }

    const model = await detectModel(brain, controller.signal);
    const res = await fetch(`${brain.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(brain.apiKey ? { Authorization: `Bearer ${brain.apiKey}` } : {}),
        ...attributionHeaders(brain),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
        stream: false,
      }),
    });
    if (!res.ok) throw await upstreamError(res, brain.label);
    await res.json().catch(() => ({}));
    return { ok: true, provider: brain.provider, model, detail: 'Linked.', latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export { BrainError };
