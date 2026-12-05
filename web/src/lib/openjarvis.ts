/* ============================================================================
   OpenJarvis surface: the read-only endpoints Honey's command deck inspects,
   plus the streaming /api/research agent.

   Everything goes through Honey Core's allow-listed tunnel, so the phone never
   needs the OpenJarvis key when the server holds it.
   ========================================================================== */

import type { BrainConfig, ServerConfig } from './types';

export interface JarvisAuth {
  brain: BrainConfig;
  accessToken: string;
}

const TUNNEL = '/api/jarvis';

export function jarvisHeaders(auth: JarvisAuth, json = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers['Content-Type'] = 'application/json';
  if (auth.accessToken) headers['X-Honey-Token'] = auth.accessToken;
  if (auth.brain.provider === 'openjarvis') {
    if (auth.brain.baseUrl) headers['X-OpenJarvis-Url'] = auth.brain.baseUrl;
    if (auth.brain.apiKey) headers['X-OpenJarvis-Key'] = auth.brain.apiKey;
  }
  return headers;
}

/** Is there any brain endpoint the deck can talk to? */
export function isJarvisLinked(brain: BrainConfig, config: ServerConfig | null): boolean {
  return Boolean(brain.provider === 'openjarvis' && brain.baseUrl) || Boolean(config?.openjarvis.configured);
}

export async function describeJarvisFailure(res: Response): Promise<string> {
  let detail = '';
  try {
    const body = await res.json();
    detail = body.error || body.detail || '';
    if (body.hint) detail = `${detail} ${body.hint}`.trim();
  } catch {
    /* not JSON */
  }
  if (res.status === 503) return detail || 'OpenJarvis is not linked. Settings → Brain → OpenJarvis.';
  if (res.status === 401 || res.status === 403) return 'That OpenJarvis key was rejected.';
  return detail || `OpenJarvis returned ${res.status}.`;
}

export async function jarvisGet<T>(path: string, auth: JarvisAuth, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${TUNNEL}/${path}`, { headers: jarvisHeaders(auth), signal });
  if (!res.ok) throw new Error(await describeJarvisFailure(res));
  return res.json() as Promise<T>;
}

/* ------------------------------------------------------------------ system */

export interface JarvisInfo {
  model?: string;
  agent?: string | null;
  engine?: string;
}

export interface JarvisAgentType {
  key: string;
  class?: string;
  accepts_tools?: boolean;
}

export interface JarvisRunningAgent {
  id: string;
  type?: string;
  status?: string;
  [key: string]: unknown;
}

export interface JarvisAgents {
  registered: JarvisAgentType[];
  running: JarvisRunningAgent[];
}

export interface JarvisChannels {
  channels: (string | { name?: string; id?: string })[];
  status?: string;
  message?: string;
}

export interface JarvisSavings {
  total_calls?: number;
  total_tokens?: number;
  total_prompt_tokens?: number;
  total_completion_tokens?: number;
  monthly_projection?: Record<string, number>;
  avg_cost_per_query?: Record<string, number>;
  [key: string]: unknown;
}

export const fetchJarvisInfo = (auth: JarvisAuth, signal?: AbortSignal) =>
  jarvisGet<JarvisInfo>('v1/info', auth, signal);

export const fetchJarvisAgents = (auth: JarvisAuth, signal?: AbortSignal) =>
  jarvisGet<JarvisAgents>('v1/agents', auth, signal);

export const fetchJarvisSkills = async (auth: JarvisAuth, signal?: AbortSignal) => {
  const data = await jarvisGet<{ skills?: { name: string }[] }>('v1/skills', auth, signal);
  return (data.skills || []).map((skill) => skill.name).filter(Boolean);
};

export const fetchJarvisChannels = (auth: JarvisAuth, signal?: AbortSignal) =>
  jarvisGet<JarvisChannels>('v1/channels', auth, signal);

export const fetchJarvisSavings = (auth: JarvisAuth, signal?: AbortSignal) =>
  jarvisGet<JarvisSavings>('v1/savings', auth, signal);

export interface JarvisRecommended {
  model?: string;
  reason?: string;
}

/** OpenJarvis ranks the models it can actually serve; the deck shows its pick. */
export const fetchJarvisRecommended = (auth: JarvisAuth, signal?: AbortSignal) =>
  jarvisGet<JarvisRecommended>('v1/recommended-model', auth, signal);

/* ---------------------------------------------------------------- research */

export interface ResearchSource {
  title?: string;
  url?: string;
  source?: string;
}

/**
 * Translate the failure modes we actually saw on a live OpenJarvis host into
 * something a person can act on.
 */
export function friendlyResearchError(message: string): string {
  const raw = (message || 'Research failed.').replace(/^TypeError:\s*/i, '').trim();
  if (/num_ctx|unexpected keyword argument/i.test(raw)) {
    return "Deep research crashed on the host: its agent sends an Ollama-only option (num_ctx) to the model. That works on Ollama/vLLM but not on a cloud engine — switch the host to a local engine, or just ask the question normally here.";
  }
  if (/Ollama embedder unavailable/i.test(raw)) {
    return 'Research is running on keyword search only (the host has no local embedder) — answers will be thinner than usual.';
  }
  if (/timed? ?out|deadline/i.test(raw)) {
    return 'The research agent ran out of time. Try a narrower question, or raise HONEY_UPSTREAM_TIMEOUT_MS.';
  }
  if (/401|403|api key|unauthori[sz]ed/i.test(raw)) {
    return 'The host rejected its own model credentials while researching. Check the provider key on the OpenJarvis box.';
  }
  return raw;
}

export interface ResearchHandlers {
  onSearchCall?: (query: string) => void;
  onSearchResult?: (hits: number, titles: string[]) => void;
  onSynthesis?: (text: string) => void;
  onSources?: (sources: ResearchSource[]) => void;
  onError?: (message: string) => void;
}

export interface ResearchResult {
  text: string;
  sources: ResearchSource[];
  /** Friendly form of the last `error` frame, if the agent failed. */
  error?: string | null;
}

function normaliseSources(raw: unknown): ResearchSource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): ResearchSource | null => {
      if (typeof item === 'string') return { title: item };
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        return {
          title: typeof record.title === 'string' ? record.title : undefined,
          url: typeof record.url === 'string' ? record.url : undefined,
          source: typeof record.source === 'string' ? record.source : undefined,
        };
      }
      return null;
    })
    .filter((value): value is ResearchSource => Boolean(value && (value.title || value.url)));
}

/** Streams OpenJarvis's research agent: search trace → synthesis → sources. */
export async function streamResearch({
  query,
  auth,
  signal,
  handlers,
}: {
  query: string;
  auth: JarvisAuth;
  signal: AbortSignal;
  handlers: ResearchHandlers;
}): Promise<ResearchResult> {
  const res = await fetch(`${TUNNEL}/api/research`, {
    method: 'POST',
    signal,
    headers: jarvisHeaders(auth, true),
    body: JSON.stringify({ query }),
  });

  if (!res.ok) throw new Error(await describeJarvisFailure(res));
  if (!res.body) throw new Error('This browser cannot read streams.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let sources: ResearchSource[] = [];
  let lastError: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of frame.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        let event: any;
        try {
          event = JSON.parse(trimmed.slice(5).trim());
        } catch {
          continue;
        }

        switch (event.type) {
          case 'search_call':
            handlers.onSearchCall?.(String(event.query || event.args?.query || query));
            break;
          case 'search_result':
            handlers.onSearchResult?.(
              Number(event.num_hits || 0),
              Array.isArray(event.top_titles) ? event.top_titles.map(String) : [],
            );
            break;
          case 'synthesis':
            if (typeof event.text === 'string') {
              text += event.text;
              handlers.onSynthesis?.(event.text);
            }
            break;
          case 'final_sources':
          case 'sources':
            sources = normaliseSources(event.sources);
            handlers.onSources?.(sources);
            break;
          case 'done':
            if (Array.isArray(event.sources) && event.sources.length) {
              sources = normaliseSources(event.sources);
              handlers.onSources?.(sources);
            }
            break;
          case 'error': {
            const friendly = friendlyResearchError(String(event.message || 'Research failed.'));
            lastError = friendly;
            handlers.onError?.(friendly);
            break;
          }
          default:
            break;
        }
      }
      boundary = buffer.indexOf('\n\n');
    }
  }

  return { text: text.trim(), sources, error: lastError };
}

const RESEARCH_PREFIX =
  /^(?:(?:hey|ok|okay)\s+)?(?:honey[,\s]+)?(?:(?:could you|can you|please)\s+)?(?:(?:run|do|start|begin)\s+)?(?:a\s+)?(?:deep\s+)?research(?:\s+(?:on|into|about))?\s*[:,]?\s*(.+)$/i;

/** "research quantum batteries" / "look into solid state cells". */
export function extractResearchQuery(input: string): string | null {
  const text = input.trim();
  const prefixed = text.match(RESEARCH_PREFIX);
  if (prefixed && prefixed[1].trim().length > 2) return prefixed[1].trim();

  const lookInto = text.match(/^(?:honey[,\s]+)?(?:look into|dig into|investigate)\s+(.+)$/i);
  if (lookInto && lookInto[1].trim().length > 2) return lookInto[1].trim();

  return null;
}
