import type { Message, Settings } from './types';

const SETTINGS_KEY = 'honey:settings:v1';
const LOG_KEY = 'honey:log:v1';
const BOOT_KEY = 'honey:booted';

export function uid(prefix = 'm'): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export const defaultSettings: Settings = {
  // '' means "automatic": use the server's brain when it has one, otherwise the
  // offline core. A fresh install therefore starts using OpenJarvis the moment
  // you link it, without touching Settings.
  brain: { provider: '', apiKey: '', baseUrl: '', model: '' },
  accessToken: '',
  address: 'sir',
  // Armed by default: the microphone opens on the first touch anywhere, so
  // saying "honey" works without hunting for the right button.
  wakeEnabled: true,
  ttsEnabled: true,
  conversation: true,
  voiceURI: '',
  rate: 1,
  notes: [],
  memory: [],
  sessionId: uid('s'),
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked — the app still works in-memory */
  }
}

export function loadSettings(): Settings {
  const stored = read<Partial<Settings>>(SETTINGS_KEY, {});
  const brain = { ...defaultSettings.brain, ...(stored.brain || {}) };
  // Older builds persisted the factory default ('demo') the moment anything was
  // saved. Treat a pristine demo brain as "automatic" so a linked server takes
  // over; once the user picks a provider, their choice sticks.
  if (brain.provider === 'demo' && !brain.apiKey && !brain.baseUrl && !brain.model) {
    brain.provider = '';
  }
  return {
    ...defaultSettings,
    ...stored,
    brain,
    notes: Array.isArray(stored.notes) ? stored.notes.slice(-100) : [],
    memory: Array.isArray(stored.memory) ? stored.memory.slice(-50) : [],
    sessionId: stored.sessionId || defaultSettings.sessionId,
  };
}

export function saveSettings(settings: Settings) {
  write(SETTINGS_KEY, settings);
}

export function loadLog(): Message[] {
  const stored = read<Message[]>(LOG_KEY, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter((m) => m && typeof m.text === 'string').slice(-80);
}

export function saveLog(messages: Message[]) {
  write(
    LOG_KEY,
    messages
      .filter((m) => !m.pending)
      .slice(-60)
      .map(({ id, role, text, at, brain, model, error }) => ({ id, role, text, at, brain, model, error })),
  );
}

export function clearLog() {
  try {
    localStorage.removeItem(LOG_KEY);
  } catch {
    /* noop */
  }
}

export function hasBooted(): boolean {
  try {
    return sessionStorage.getItem(BOOT_KEY) === '1';
  } catch {
    return false;
  }
}

export function markBooted() {
  try {
    sessionStorage.setItem(BOOT_KEY, '1');
  } catch {
    /* noop */
  }
}
