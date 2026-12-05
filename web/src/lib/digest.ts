/* ============================================================================
   Morning digest — OpenJarvis's signature feature, inside the HUD.
   GET  /api/digest          → latest artifact (text, sections, audio_available)
   POST /api/digest/generate → run the whole morning_digest agent (slow!)
   GET  /api/digest/audio    → the rendered mp3
   ========================================================================== */

import type { BrainConfig } from './types';

export interface DigestSection {
  title?: string;
  body?: string;
  [key: string]: unknown;
}

export interface DigestMeta {
  text?: string;
  sections?: DigestSection[] | unknown;
  sources_used?: unknown;
  generated_at?: string;
  model_used?: string;
  voice_used?: string;
  audio_available?: boolean;
}

export interface Digest {
  meta: DigestMeta;
  audio: Blob | null;
  generated: boolean;
}

const BASE = '/api/jarvis/api/digest';

function headers(brain: BrainConfig, accessToken: string, json = false): Record<string, string> {
  const out: Record<string, string> = {};
  if (json) out['Content-Type'] = 'application/json';
  if (accessToken) out['X-Honey-Token'] = accessToken;
  // When the phone owns the OpenJarvis credentials, relay them per request.
  if (brain.provider === 'openjarvis') {
    if (brain.baseUrl) out['X-OpenJarvis-Url'] = brain.baseUrl;
    if (brain.apiKey) out['X-OpenJarvis-Key'] = brain.apiKey;
  }
  return out;
}

async function describeFailure(res: Response): Promise<string> {
  let detail = '';
  try {
    const body = await res.json();
    detail = body.error || body.detail || '';
    if (body.hint) detail = `${detail} ${body.hint}`.trim();
  } catch {
    /* not JSON */
  }
  if (res.status === 503) {
    return detail || 'OpenJarvis is not linked yet. Settings → Brain → OpenJarvis.';
  }
  if (res.status === 404) {
    return detail || 'No digest for today yet — generate one.';
  }
  return detail || `Digest request failed (${res.status}).`;
}

export interface LoadDigestOptions {
  brain: BrainConfig;
  accessToken: string;
  force?: boolean;
  signal?: AbortSignal;
}

export async function loadDigest({ brain, accessToken, force = false, signal }: LoadDigestOptions): Promise<Digest> {
  const head = headers(brain, accessToken);
  let generated = false;

  let latest = await fetch(BASE, { headers: head, signal });

  if (latest.status === 404 || force) {
    const gen = await fetch(`${BASE}/generate`, {
      method: 'POST',
      headers: headers(brain, accessToken, true),
      body: '{}',
      signal,
    });
    if (!gen.ok) throw new Error(await describeFailure(gen));
    const genBody = await gen.json().catch(() => ({}));
    generated = true;

    latest = await fetch(BASE, { headers: head, signal });
    if (!latest.ok) {
      // Generation succeeded but nothing was stored — fall back to its text.
      const meta: DigestMeta = { text: genBody.text || '', audio_available: false, generated_at: new Date().toISOString() };
      return { meta, audio: null, generated };
    }
  }

  if (!latest.ok) throw new Error(await describeFailure(latest));

  const meta = (await latest.json()) as DigestMeta;
  let audio: Blob | null = null;

  if (meta.audio_available !== false) {
    const audioRes = await fetch(`${BASE}/audio`, { headers: head, signal });
    if (audioRes.ok) {
      audio = await audioRes.blob();
    }
  }

  return { meta, audio, generated };
}

/** One-line summary for the transcript bubble. */
export function digestToMessage(meta: DigestMeta): string {
  const text = (meta.text || '').trim();
  if (!text) return 'Your briefing is ready to play.';
  const clipped = text.length > 1400 ? `${text.slice(0, 1397).trimEnd()}…` : text;
  return clipped;
}

/** Voice/CLI trigger: "honey, morning briefing" should not need a model. */
export function isBriefingIntent(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:hey |ok |okay |yo )?(?:honey|jarvis) /, '')
    .trim();
  return /^(?:(?:play|read|give me|run|start|make|do|whats|what is|show me) )?(?:me )?(?:the |my )?(?:morning |daily |today s |todasy )?(?:briefing|digest|morning digest|daily briefing|news roundup)(?: please| now)?$/.test(
    t,
  );
}
