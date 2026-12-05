/**
 * Honey Core — configuration.
 *
 * Every value is optional. Honey boots in "demo" mode with zero configuration,
 * then upgrades itself the moment you give it a brain: either a hosted provider
 * key (OpenAI / Groq / OpenRouter / Gemini / Anthropic) or your own OpenJarvis
 * server (cloud VM, Render, or a box on your desk exposed through a tunnel).
 */

const env = process.env;

function int(value, fallback) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  version: '0.1.0',
  name: 'Honey',
  wakeWord: (env.HONEY_WAKE_WORD || 'honey').toLowerCase(),

  /** Bearer token required from the browser when set. */
  accessToken: env.HONEY_ACCESS_TOKEN || '',

  /** Server-side default brain (used when the phone hasn't supplied its own). */
  brain: {
    // Setting OPENJARVIS_URL alone is enough: it becomes the server brain, so a
    // phone that has never been configured talks to your own core immediately.
    provider: (env.HONEY_PROVIDER || (env.OPENJARVIS_URL ? 'openjarvis' : '')).toLowerCase(), // openai|groq|openrouter|anthropic|gemini|openjarvis|ollama|custom
    apiKey: env.HONEY_API_KEY || '',
    baseUrl: env.HONEY_BASE_URL || '',
    model: env.HONEY_MODEL || env.OPENJARVIS_MODEL || '',
    temperature: Number(env.HONEY_TEMPERATURE || 0.6),
  },

  /** Is a server brain configured? (keys never leave the server) */
  get hasServerBrain() {
    if (this.brain.provider === 'openjarvis') return Boolean(this.openjarvis.url);
    return Boolean(this.brain.provider && (this.brain.apiKey || this.brain.baseUrl));
  },

  /** OpenJarvis API server (OpenAI-compatible). */
  openjarvis: {
    url: (env.OPENJARVIS_URL || '').replace(/\/+$/, ''),
    apiKey: env.OPENJARVIS_API_KEY || '',
    model: env.OPENJARVIS_MODEL || '',
    agent: env.OPENJARVIS_AGENT || '',
  },

  /**
   * Skills you installed on the OpenJarvis host. The 1.0.x `/v1/skills` endpoint
   * lists an in-process Python registry, not `~/.openjarvis/skills/`, so it
   * reports an empty list even after `jarvis skill install …`. Declaring them
   * here lets the command deck show the real set.
   */
  skills: (env.HONEY_SKILLS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),

  /** Optional Supabase persistence for cross-device chat history. */
  supabase: {
    url: (env.SUPABASE_URL || '').replace(/\/+$/, ''),
    key: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || '',
    table: env.SUPABASE_MESSAGES_TABLE || 'honey_messages',
  },

  /** Reject private/loopback endpoints (set on public deployments). */
  strictUrls: env.HONEY_STRICT_URLS === '1',

  /** Extra CORS origins for native wrappers. Empty = same-origin only. */
  corsOrigins: (env.HONEY_CORS_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),

  limits: {
    maxMessages: int(env.HONEY_MAX_MESSAGES, 24),
    maxBodyKb: int(env.HONEY_MAX_BODY_KB, 128),
    chatPerMinute: int(env.HONEY_CHAT_PER_MINUTE, 40),
    upstreamTimeoutMs: int(env.HONEY_UPSTREAM_TIMEOUT_MS, 90_000),
  },

  demo: {
    /** Offline demo engine is always available. */
    enabled: env.HONEY_DEMO_ENGINE !== 'off',
  },
};

export const isProd = env.NODE_ENV === 'production';
