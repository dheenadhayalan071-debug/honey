export type Role = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  role: Role;
  text: string;
  at: number;
  brain?: string;
  model?: string | null;
  error?: boolean;
  pending?: boolean;
}

export interface BrainConfig {
  provider: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface Settings {
  brain: BrainConfig;
  accessToken: string;
  address: string;
  wakeEnabled: boolean;
  ttsEnabled: boolean;
  /** Hands-free back-and-forth: after Honey speaks, open the mic again. */
  conversation: boolean;
  voiceURI: string;
  rate: number;
  notes: string[];
  memory: string[];
  sessionId: string;
}

export interface ProviderSpec {
  id: string;
  label: string;
  hint?: string;
  needsUrl?: boolean;
  defaultUrl?: string;
  defaultModel?: string;
  kind?: string;
}

export interface ServerConfig {
  name: string;
  version: string;
  wakeWord: string;
  demo: boolean;
  serverBrain: { available: boolean; provider?: string; model?: string; keySource?: string; temperature?: number };
  openjarvis: { configured: boolean; model: string };
  /** Skills declared with HONEY_SKILLS (see docs/CONNECT.md — /v1/skills is empty on 1.0.x). */
  skills?: { declared: string[] };
  sync: boolean;
  requiresToken: boolean;
  providers: ProviderSpec[];
}

export type Action =
  | { type: 'timer'; seconds: number; label?: string }
  | { type: 'note'; text: string }
  | { type: 'open'; url: string; label?: string }
  | { type: 'remember'; key: string; value: string }
  | { type: 'clearNotes' }
  | { type: 'fx'; name: string };

export type ChatEvent =
  | { type: 'meta'; brain: { provider: string; label: string; model: string | null; kind?: string } }
  | { type: 'delta'; text: string }
  | { type: 'thought'; text: string }
  | { type: 'action'; action: Action }
  | { type: 'status'; phase: 'waiting' | 'working'; seconds?: number; note?: string }
  | { type: 'error'; message: string; provider?: string }
  | { type: 'done'; text: string; brain: string; model: string | null };

export interface Timer {
  id: string;
  label: string;
  endsAt: number;
  done?: boolean;
}

export type HudState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
