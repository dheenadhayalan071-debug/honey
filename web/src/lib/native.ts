/* ============================================================================
   Native shell bridge (Expo / APK / iOS).

   Android WebView and iOS WKWebView do not implement the Web Speech API the way
   Chrome does — especially continuous recognition, which the wake word needs.
   When Honey runs inside the native wrapper we swap the browser speech objects
   for shims that forward to expo-speech-recognition and expo-speech, so
   VoiceLink and Speaker work completely unchanged.
   ========================================================================== */

type Payload = Record<string, any> & { type: string };

interface NativeRecognitionInstance {
  _deliver(payload: Payload): void;
}

const recognizers = new Set<NativeRecognitionInstance>();
const ttsPending = new Map<string, any>();

let installed = false;
let tts: any = null;
let utteranceCounter = 0;

const w = () => window as any;

function post(payload: Payload) {
  try {
    w().ReactNativeWebView?.postMessage(JSON.stringify({ channel: 'honey', ...payload }));
  } catch {
    /* shell gone — nothing to do */
  }
}

export function nativeShell(): boolean {
  return Boolean(w().ReactNativeWebView);
}

/* ------------------------------------------------------------ recognition */

class NativeRecognition implements NativeRecognitionInstance {
  continuous = true;
  interimResults = true;
  lang = 'en-GB';
  maxAlternatives = 1;
  onresult: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;
  onnomatch: (() => void) | null = null;

  private running = false;

  constructor() {
    recognizers.add(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    post({
      type: 'stt:start',
      lang: this.lang || 'en-GB',
      continuous: Boolean(this.continuous),
      interim: Boolean(this.interimResults),
    });
  }

  stop() {
    if (!this.running) return;
    post({ type: 'stt:stop' });
  }

  abort() {
    this.running = false;
    post({ type: 'stt:abort' });
  }

  _deliver(payload: Payload) {
    switch (payload.type) {
      case 'stt:started':
        this.onstart?.();
        break;
      case 'stt:result': {
        const finalText = String(payload.final || '');
        const interimText = String(payload.interim || '');
        if (!finalText && !interimText) return;

        // Mimic the Web Speech results list: [0].transcript + .isFinal
        const entry: any = [{ transcript: finalText || interimText, confidence: 0.9 }];
        entry.isFinal = Boolean(finalText);
        const results: any = [entry];
        results.length = 1;

        this.onresult?.({ resultIndex: 0, results, resultLength: 1 });
        break;
      }
      case 'stt:end':
        this.running = false;
        this.onend?.();
        break;
      case 'stt:error':
        this.running = false;
        this.onerror?.({ error: payload.error || 'unknown', message: payload.message || '' });
        this.onend?.();
        break;
      default:
        break;
    }
  }
}

function installRecognition() {
  const target = window as any;
  target.SpeechRecognition = NativeRecognition;
  target.webkitSpeechRecognition = NativeRecognition;
}

/* -------------------------------------------------------------------- tts */

class NativeUtterance {
  id: string;
  text: string;
  lang = 'en-GB';
  rate = 1;
  pitch = 0.92;
  volume = 1;
  voice: any = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onpause: (() => void) | null = null;
  onresume: (() => void) | null = null;
  onboundary: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
    utteranceCounter += 1;
    this.id = `utt-${utteranceCounter}`;
  }
}

function installTts() {
  const voices = [
    { voiceURI: 'honey-native', name: 'Honey (device voice)', lang: 'en-GB', localService: true, default: true },
  ];

  tts = {
    speaking: false,
    pending: false,
    paused: false,
    onvoiceschanged: null as any,

    getVoices: () => voices,

    speak(utterance: NativeUtterance) {
      const text = String(utterance.text || '');
      if (!text.trim()) {
        window.setTimeout(() => utterance.onend?.(), 0);
        return;
      }
      ttsPending.set(utterance.id, utterance);
      tts.speaking = true;
      post({
        type: 'tts:speak',
        id: utterance.id,
        text,
        lang: utterance.lang || 'en-GB',
        rate: utterance.rate || 1,
        pitch: utterance.pitch || 1,
      });
    },

    cancel() {
      ttsPending.clear();
      tts.speaking = false;
      post({ type: 'tts:cancel' });
    },

    pause() {
      post({ type: 'tts:pause' });
    },
    resume() {
      post({ type: 'tts:resume' });
    },
  };

  (window as any).speechSynthesis = tts;
  (window as any).SpeechSynthesisUtterance = NativeUtterance;
}

function handleTts(payload: Payload) {
  const utterance = ttsPending.get(String(payload.id || ''));
  switch (payload.type) {
    case 'tts:started':
      utterance?.onstart?.();
      break;
    case 'tts:done':
      ttsPending.delete(String(payload.id || ''));
      if (!ttsPending.size) tts.speaking = false;
      utterance?.onend?.();
      break;
    case 'tts:error':
      ttsPending.delete(String(payload.id || ''));
      if (!ttsPending.size) tts.speaking = false;
      utterance?.onerror?.({ error: payload.error || 'tts' });
      break;
    case 'tts:stopped':
      if (!ttsPending.size) tts.speaking = false;
      break;
    default:
      break;
  }
}

/* --------------------------------------------------------------- haptics */

function installHaptics() {
  try {
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: (pattern: number | number[]) => {
        post({ type: 'haptic', pattern });
        return true;
      },
    });
  } catch {
    /* some engines make navigator.vibrate non-configurable */
  }
}

/* ---------------------------------------------------------------- wiring */

function dispatch(payload: Payload) {
  if (!payload || typeof payload.type !== 'string') return;

  if (payload.type.startsWith('stt:')) {
    for (const recognizer of recognizers) recognizer._deliver(payload);
    return;
  }
  if (payload.type.startsWith('tts:')) {
    handleTts(payload);
    return;
  }
  if (payload.type === 'native:ready') {
    document.documentElement.dataset.honeyShell = 'native';
    document.documentElement.dataset.honeyShellPlatform = String(payload.platform || 'native');
  }
}

/**
 * Call once, before React renders. No-op in a normal browser.
 * Returns true when the native bridge is active.
 */
export function installNativeBridge(): boolean {
  if (installed) return nativeShell();
  if (!nativeShell()) return false;

  installed = true;
  installRecognition();
  installTts();
  installHaptics();

  const receive = (payload: Payload) => dispatch(payload);
  w().__honeyNativeHandler = receive;

  const queue = w().__honeyNativeQueue;
  if (Array.isArray(queue)) {
    for (const item of queue) receive(item);
    w().__honeyNativeQueue = [];
  }

  post({ type: 'hello', platform: 'webview', ua: navigator.userAgent });
  return true;
}
