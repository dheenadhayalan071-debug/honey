/* ============================================================================
   Voice: recognition (wake word + dictation) and speech synthesis.
   Both use the browser's built-in engines — no audio ever leaves the phone
   except through the browser's own speech service.
   ========================================================================== */

type RecognitionCtor = new () => any;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function speechSupported(): boolean {
  return Boolean(recognitionCtor());
}

export function synthSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export interface VoiceHandlers {
  onWake?: () => void;
  onCommand?: (text: string) => void;
  onInterim?: (text: string) => void;
  onUtterance?: (text: string) => void;
  onError?: (code: string) => void;
  onListeningChange?: (listening: boolean) => void;
}

type Mode = 'off' | 'wake' | 'dictate';

const clean = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * VoiceLink keeps one microphone session alive and switches between
 * "listen for the wake word" and "transcribe this one command".
 */
export class VoiceLink {
  private rec: any = null;
  private mode: Mode = 'off';
  private keyword = 'honey';
  private handlers: VoiceHandlers;
  private restartTimer: number | null = null;
  private dictationTimer: number | null = null;
  private awaitingCommandUntil = 0;
  private lastEmitted = '';
  private manualStop = false;
  private starting = false;

  constructor(handlers: VoiceHandlers) {
    this.handlers = handlers;
  }

  get supported() {
    return Boolean(recognitionCtor());
  }

  get listening() {
    return this.mode !== 'off';
  }

  get activeMode() {
    return this.mode;
  }

  setKeyword(word: string) {
    this.keyword = clean(word) || 'honey';
  }

  private build() {
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.maxAlternatives = 1;

    rec.onresult = (event: any) => {
      const results = Array.from(event.results) as any[];
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < results.length; i += 1) {
        const result = results[i];
        const transcript = result[0]?.transcript || '';
        if (result.isFinal) finalText += transcript;
        else interim += transcript;
      }
      this.handleTranscript(finalText, interim);
    };

    rec.onerror = (event: any) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.handlers.onError?.(event.error);
        this.hardStop();
        return;
      }
      this.handlers.onError?.(event.error);
    };

    rec.onend = () => {
      this.starting = false;
      if (this.mode === 'off' || this.manualStop) return;
      if (this.restartTimer) window.clearTimeout(this.restartTimer);
      this.restartTimer = window.setTimeout(() => {
        if (this.mode === 'off') return;
        try {
          rec.start();
          this.starting = true;
        } catch {
          /* already started */
        }
      }, this.mode === 'wake' ? 280 : 160);
    };

    return rec;
  }

  private handleTranscript(finalText: string, interim: string) {
    this.handlers.onInterim?.(interim || finalText);

    if (this.mode === 'dictate') {
      if (finalText.trim()) {
        const text = finalText.trim();
        if (text.toLowerCase() !== this.lastEmitted) {
          this.lastEmitted = text.toLowerCase();
          this.handlers.onUtterance?.(text);
        }
        this.stopDictation();
      }
      return;
    }

    if (this.mode !== 'wake') return;

    const keyword = this.keyword;
    const finalClean = clean(finalText);
    const interimClean = clean(interim);
    const watching = Date.now() < this.awaitingCommandUntil;

    // Keyword spotted in the live transcript — arm and give the user the cue
    // immediately (this is what makes the wake word feel instant).
    if (!watching && interimClean.includes(keyword)) {
      this.awaitingCommandUntil = Date.now() + 9000;
      this.handlers.onWake?.();
    }

    if (!finalClean) return;

    const armed = Date.now() < this.awaitingCommandUntil;
    if (!armed && !finalClean.includes(keyword)) return;

    // Strip the wake word (and anything before it) from the command.
    const index = finalClean.indexOf(keyword);
    const command = (index >= 0 ? finalClean.slice(index + keyword.length) : finalClean).trim();

    this.awaitingCommandUntil = 0;
    if (command.length < 2) return; // wake word only — keep waiting
    if (command === this.lastEmitted) return;

    this.lastEmitted = command;
    this.handlers.onCommand?.(command);
    this.cycle();
  }

  /** Restart the recogniser so a transcript can't fire twice. */
  private cycle() {
    try {
      this.rec?.stop();
    } catch {
      /* noop */
    }
  }

  private ensureStarted() {
    if (!this.rec) this.rec = this.build();
    if (!this.rec || this.starting) return;
    try {
      this.lastEmitted = '';
      this.rec.start();
      this.starting = true;
    } catch {
      /* InvalidStateError means it is already running */
    }
  }

  startWake(keyword = this.keyword) {
    if (!this.supported) return false;
    this.keyword = clean(keyword) || 'honey';
    this.manualStop = false;
    this.mode = 'wake';
    this.awaitingCommandUntil = 0;
    this.ensureStarted();
    this.handlers.onListeningChange?.(true);
    return true;
  }

  startDictation() {
    if (!this.supported) return false;
    this.manualStop = false;
    this.mode = 'dictate';
    this.lastEmitted = '';
    this.ensureStarted();
    this.handlers.onListeningChange?.(true);
    if (this.dictationTimer) window.clearTimeout(this.dictationTimer);
    this.dictationTimer = window.setTimeout(() => this.stopDictation(), 15_000);
    return true;
  }

  stopDictation() {
    if (this.dictationTimer) window.clearTimeout(this.dictationTimer);
    this.dictationTimer = null;
    this.mode = 'off';
    this.awaitingCommandUntil = 0;
    this.manualStop = true;
    try {
      this.rec?.stop();
    } catch {
      /* noop */
    }
    this.handlers.onListeningChange?.(false);
  }

  /** Pause the microphone entirely (used while speaking, to avoid feedback). */
  pause() {
    this.mode = 'off';
    this.manualStop = true;
    if (this.restartTimer) window.clearTimeout(this.restartTimer);
    try {
      this.rec?.stop();
    } catch {
      /* noop */
    }
    this.handlers.onListeningChange?.(false);
  }

  stop() {
    this.pause();
    this.rec = null;
    this.starting = false;
  }

  private hardStop() {
    this.mode = 'off';
    this.manualStop = true;
    if (this.restartTimer) window.clearTimeout(this.restartTimer);
    this.handlers.onListeningChange?.(false);
  }
}

/* ------------------------------------------------------------------- TTS */

export class Speaker {
  private queue: string[] = [];
  private current: SpeechSynthesisUtterance | null = null;
  private voiceURI = '';
  private rate = 1;
  private onSpeakingChange?: (speaking: boolean) => void;
  private primed = false;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
    this.loadVoices();
    if (synthSupported()) window.speechSynthesis.onvoiceschanged = () => this.loadVoices();
  }

  get voices(): SpeechSynthesisVoice[] {
    if (!synthSupported()) return [];
    return window.speechSynthesis.getVoices();
  }

  private loadVoices() {
    if (!synthSupported()) return;
    const voices = window.speechSynthesis.getVoices();
    if (!this.voiceURI && voices.length) this.voiceURI = pickVoice(voices)?.voiceURI || '';
  }

  setVoice(uri: string) {
    this.voiceURI = uri || pickVoice(this.voices)?.voiceURI || '';
  }

  setRate(rate: number) {
    this.rate = Math.min(1.6, Math.max(0.7, rate));
  }

  /** iOS will not speak until a gesture has touched the engine. */
  prime() {
    if (!synthSupported() || this.primed) return;
    this.primed = true;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    } catch {
      /* noop */
    }
  }

  get speaking() {
    return Boolean(this.current) || this.queue.length > 0;
  }

  enqueue(text: string) {
    const cleaned = stripForSpeech(text);
    if (!cleaned) return;
    this.queue.push(cleaned);
    if (!this.current) this.next();
  }

  speakNow(text: string) {
    this.cancel();
    this.enqueue(text);
  }

  cancel() {
    this.queue = [];
    this.current = null;
    if (synthSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* noop */
      }
    }
    this.onSpeakingChange?.(false);
  }

  private next() {
    if (!synthSupported()) return;
    const text = this.queue.shift();
    if (!text) {
      this.current = null;
      this.onSpeakingChange?.(false);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    const voices = this.voices;
    const voice = voices.find((v) => v.voiceURI === this.voiceURI) || pickVoice(voices);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'en-GB';
    utterance.rate = this.rate;
    utterance.pitch = 0.92;
    utterance.volume = 1;

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      this.current = null;
      this.next();
    };

    utterance.onend = finish;
    utterance.onerror = finish;
    this.current = utterance;
    this.onSpeakingChange?.(true);
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }
}

function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const english = voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
  const pool = english.length ? english : voices;
  const preferred = [
    'Daniel',
    'Arthur',
    'Oliver',
    'Ryan',
    'Google UK English Male',
    'Microsoft Ryan',
    'Google UK English Female',
    'Serena',
  ];
  for (const name of preferred) {
    const match = pool.find((v) => v.name.toLowerCase().includes(name.toLowerCase()));
    if (match) return match;
  }
  return pool.find((v) => /en-GB/i.test(v.lang)) || pool[0];
}

/** Speakable form: no markdown, no URLs, sensible pauses. */
export function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/[*_#>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function englishVoices(): SpeechSynthesisVoice[] {
  if (!synthSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  return voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
}
