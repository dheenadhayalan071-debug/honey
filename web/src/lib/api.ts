import type { BrainConfig, ChatEvent, Message, ServerConfig } from './types';

function authHeaders(accessToken: string): Record<string, string> {
  return accessToken ? { 'X-Honey-Token': accessToken } : {};
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const data = await res.json();
    return data.error || data.detail || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export async function fetchConfig(): Promise<ServerConfig> {
  const res = await fetch('/api/system/config');
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

export interface ChatRequest {
  messages: Message[];
  brain: BrainConfig;
  accessToken: string;
  context: Record<string, unknown>;
  sessionId: string;
  signal: AbortSignal;
  onEvent: (event: ChatEvent) => void;
}

/** POST /api/chat and consume the SSE token stream. */
export async function streamChat({ messages, brain, accessToken, context, sessionId, signal, onEvent }: ChatRequest) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...authHeaders(accessToken) },
    body: JSON.stringify({
      messages: messages
        .filter((m) => m.role !== 'system' && m.text.trim())
        .slice(-16)
        .map((m) => ({ role: m.role, content: m.text })),
      brain,
      context,
      sessionId,
      stream: true,
    }),
  });

  if (!res.ok) throw new Error(await errorMessage(res));
  if (!res.body) throw new Error('This browser cannot read streams.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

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
        try {
          onEvent(JSON.parse(trimmed.slice(5).trim()) as ChatEvent);
        } catch {
          /* malformed frame — ignore rather than kill the reply */
        }
      }
      boundary = buffer.indexOf('\n\n');
    }
  }
}

export interface TestResult {
  ok: boolean;
  provider?: string;
  model?: string;
  detail?: string;
  hint?: string;
  latencyMs?: number;
}

export async function testBrain(brain: BrainConfig, accessToken: string): Promise<TestResult> {
  const res = await fetch('/api/system/brain/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(accessToken) },
    body: JSON.stringify(brain),
  });
  if (!res.ok) return { ok: false, detail: await errorMessage(res) };
  return res.json();
}

export interface DiagnoseStep {
  name: string;
  ok: boolean;
  detail: string;
}

export interface BrainDiagnosis {
  ok: boolean;
  provider?: string;
  model?: string | null;
  ms?: number;
  steps: DiagnoseStep[];
}

export async function diagnoseBrain(brain: BrainConfig, accessToken: string): Promise<BrainDiagnosis> {
  const res = await fetch('/api/system/brain/diagnose', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(accessToken) },
    body: JSON.stringify(brain),
  });
  if (!res.ok) return { ok: false, steps: [{ name: 'request', ok: false, detail: await errorMessage(res) }] };
  return res.json();
}

export interface HistoryRow {
  role: string;
  content: string;
  created_at: string;
}

export async function fetchHistory(
  sessionId: string,
  accessToken: string,
): Promise<{ enabled: boolean; messages: HistoryRow[] }> {
  const res = await fetch(`/api/system/history?sessionId=${encodeURIComponent(sessionId)}`, {
    headers: authHeaders(accessToken),
  });
  if (!res.ok) return { enabled: false, messages: [] };
  return res.json();
}

export async function deleteHistory(sessionId: string, accessToken: string) {
  await fetch(`/api/system/history?sessionId=${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: authHeaders(accessToken),
  });
}
