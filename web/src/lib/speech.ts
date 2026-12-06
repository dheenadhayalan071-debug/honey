/* ============================================================================
   Voice: recognition (wake word + dictation) and speech synthesis.
   Both use the browser's built-in engines — no audio ever leaves the phone
   except through the browser's own speech service.
   ========================================================================== */

import { cleanTranscript as clean, wakeIndex } from './wake';
import { mergeTranscript, shouldCommit } from './endpoint';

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
  /** The recogniser opened (true) or lost (false) the microphone. */
  onEngine?: (alive: boolean) => void;
}

type Mode = 'off' | 'wake' | 'dictate';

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
  private lastWakeAt = 0;
  /* ---- end-of-speech detection ---- */
  private liveText = '';
  private liveSince = 0;
  private lastResultAt = 0;
  private endpointTimer: number | null = null;
  /** True once the engine said "sound stopped" since the last submission. */
  private sawSpeechEnd = false;
  private speechEndAt = 0;
  /** Whether the recogniser currently has the microphone open. */
  private alive = false;
  private watchdogTimer: number | null = null;
  private startAttemptAt = 0;
  private lastStartFailure = 0;
  /** Finals already folded into the sentence being built (Chrome finalises early). */
  private finals = '';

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

  /** True while the recogniser actually holds the microphone. */
  get micLive() {
    return this.alive;
  }

  setKeyword(word: string) {
    this.keyword = clean(word) || 'honey';
  }

  private wakeIndex(text: string): number {
    return wakeIndex(text, this.keyword);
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

    rec.onstart = () => {
      this.alive = true;
      this.starting = false;
      this.handlers.onEngine?.(true);
    };

    rec.onaudiostart = () => {
      this.alive = true;
    };

    // The engine's own end-of-speech signal. This is the honest version of the
    // silence timer: no second microphone stream, just what Chrome already knows.
    rec.onspeechend = () => {
      if (this.mode === 'off' || !this.liveText.trim()) return;
      this.sawSpeechEnd = true;
      this.speechEndAt = Date.now();
      this.startEndpoint();
    };

    rec.onsoundend = () => {
      if (this.mode === 'off' || !this.liveText.trim()) return;
      this.sawSpeechEnd = true;
      if (!this.speechEndAt) this.speechEndAt = Date.now();
      this.startEndpoint();
    };

    rec.onerror = (event: any) => {
      if (event.error === 'aborted') return;
      // 'no-speech' is normal when nothing is being said; only report it if we
      // are actively waiting for one dictation and it keeps happening.
      if (event.error === 'no-speech') {
        this.alive = false;
        return;
      }
      this.alive = false;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.handlers.onError?.(event.error);
        this.hardStop();
        return;
      }
      this.handlers.onError?.(event.error);
    };

    rec.onend = () => {
      this.starting = false;
      this.alive = false;
      this.handlers.onEngine?.(false);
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

  /**
   * End of speech, not end of a timer.
   *
   * Chrome finalises results whenever it feels like it, so sending on the first
   * final cut people off ("wh" then "o are you"), and a blind timer cut them off
   * mid-breath. The recogniser also tells us when sound actually stopped
   * (onspeechend) and whether the microphone is live (onstart) — so we use the
   * engine's own signals instead of opening a *second* microphone stream. That
   * second stream was a mistake: on Android it fought the recogniser for the
   * microphone and capture came back empty.
   */
  /**
   * Keep the microphone open. Android's recogniser dies quietly — sometimes
   * without firing onend — so restart it whenever it is meant to be listening
   * but the engine says it is not.
   */
  private startWatchdog() {
    if (this.watchdogTimer != null) return;
    this.watchdogTimer = window.setInterval(() => {
      if (this.mode == 'off') return;
      // A start() that never opens the mic is a failure, not a success.
      if (this.starting && !this.alive && Date.now() - this.startAttemptAt > 5000) {
        this.starting = false;
        if (Date.now() - this.lastStartFailure > 20_000) {
          this.lastStartFailure = Date.now();
          this.handlers.onError?.('start-failed');
        }
      }
      if (this.alive || this.starting) return;
      this.ensureStarted();
    }, 3000);
  }

  private stopWatchdog() {
    if (this.watchdogTimer != null) window.clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  private startEndpoint() {
    if (this.endpointTimer != null) return;
    this.endpointTimer = window.setInterval(() => this.checkEndpoint(), 150);
  }

  private stopEndpoint() {
    if (this.endpointTimer != null) window.clearInterval(this.endpointTimer);
    this.endpointTimer = null;
  }

  private noteLive(text: string) {
    if (!text) return;
    if (!this.liveText) this.liveSince = Date.now();
    this.liveText = text;
    this.lastResultAt = Date.now();
    this.startEndpoint();
  }

  private checkEndpoint() {
    if (!this.liveText.trim()) return;
    const now = Date.now();
    // Silence is measured from the last thing we heard, and only counts once the
    // engine has said that sound stopped — otherwise waiting for a final result
    // looks identical to a person thinking.
    const stable = now - this.lastResultAt;
    const done = shouldCommit({
      stable,
      quiet: this.sawSpeechEnd ? stable : 0,
      gated: this.sawSpeechEnd,
      waited: now - this.liveSince,
    });
    if (done) this.commitLive();
  }

  /** Submit what has been heard so far — the "Send" button while listening. */
  sendNow(): boolean {
    if (!this.liveText.trim()) return false;
    this.commitLive();
    return true;
  }

  private commitLive() {
    this.stopEndpoint();
    const text = this.liveText.trim();
    this.liveText = '';
    this.finals = '';
    this.sawSpeechEnd = false;
    this.speechEndAt = 0;
    if (!text) return;

    if (this.mode === 'dictate') {
      if (text.toLowerCase() === this.lastEmitted) return;
      this.lastEmitted = text.toLowerCase();
      this.handlers.onUtterance?.(text);
      this.stopDictation();
      return;
    }

    if (this.mode !== 'wake') return;
    if (text.toLowerCase() === this.lastEmitted) return;
    this.lastEmitted = text.toLowerCase();
    this.awaitingCommandUntil = 0;
    this.handlers.onCommand?.(text);
    this.cycle();
  }

  private handleTranscript(finalSegment: string, interim: string) {
    const merged = mergeTranscript(this.finals, finalSegment, interim);
    this.finals = merged.finals;
    const combined = merged.text;
    this.handlers.onInterim?.(combined);

    if (this.mode === 'dictate') {
      if (combined) this.noteLive(combined);
      return;
    }

    if (this.mode !== 'wake' || !combined) return;

    const keyword = this.keyword;
    const spoken = clean(combined);
    const watching = Date.now() < this.awaitingCommandUntil;

    // Keyword spotted in the live transcript — arm and give the user the cue
    // immediately (this is what makes the wake word feel instant). A 3 s
    // cooldown stops one utterance from firing the cue twice.
    if (!watching && this.wakeIndex(spoken) >= 0 && Date.now() - this.lastWakeAt > 3000) {
      this.lastWakeAt = Date.now();
      this.awaitingCommandUntil = Date.now() + 12_000;
      this.handlers.onWake?.();
    }

    const armed = Date.now() < this.awaitingCommandUntil;
    const index = this.wakeIndex(spoken);
    if (!armed && index < 0) return;

    // Strip the wake word (and anything before it) from the command.
    const command = (index >= 0 ? spoken.slice(index + keyword.length) : spoken).trim();
    if (command.length < 2) return; // wake word only — keep waiting
    this.noteLive(command);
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
    this.startWatchdog();
    if (!this.rec || this.starting) return;
    try {
      this.lastEmitted = '';
      this.rec.start();
      this.starting = true;
      this.startAttemptAt = Date.now();
    } catch (error: any) {
      const name = String(error?.name || error?.error || error || '');
      if (/invalidstate/i.test(name)) {
        // Already running — treat it as alive rather than dead.
        this.starting = true;
        this.startAttemptAt = Date.now();
        return;
      }
      this.starting = false;
      this.lastStartFailure = Date.now();
      this.handlers.onError?.(/not.?allowed/i.test(name) ? 'not-allowed' : 'start-failed');
    }
  }

  startWake(keyword = this.keyword) {
    if (!this.supported) return false;
    this.keyword = clean(keyword) || 'honey';
    this.manualStop = false;
    this.mode = 'wake';
    this.finals = '';
    this.liveText = '';
    this.sawSpeechEnd = false;
    this.awaitingCommandUntil = 0;
    this.ensureStarted();
    this.handlers.onListeningChange?.(true);
    return true;
  }

  startDictation(windowMs = 15_000) {
    if (!this.supported) return false;
    this.manualStop = false;
    this.mode = 'dictate';
    this.lastEmitted = '';
    this.finals = '';
    this.liveText = '';
    this.sawSpeechEnd = false;
    this.ensureStarted();
    this.handlers.onListeningChange?.(true);
    if (this.dictationTimer) window.clearTimeout(this.dictationTimer);
    this.dictationTimer = window.setTimeout(() => this.stopDictation(), windowMs);
    return true;
  }

  stopDictation() {
    if (this.dictationTimer) window.clearTimeout(this.dictationTimer);
    this.dictationTimer = null;
    this.stopEndpoint();
    this.stopWatchdog();
    this.liveText = '';
    this.finals = '';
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
    this.stopEndpoint();
    this.stopWatchdog();
    this.liveText = '';
    this.finals = '';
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
    this.stopEndpoint();
    this.stopWatchdog();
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
    // Android Chrome sometimes never fires `onend` (tab backgrounded, voice
    // swapped mid-utterance). Without a guard the queue wedges and Honey goes
    // permanently mute, which reads as "it stopped talking to me".
    let guard: number | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (guard) window.clearTimeout(guard);
      this.current = null;
      this.next();
    };
    guard = window.setTimeout(finish, Math.min(60_000, 4000 + text.length * 90));

    utterance.onend = finish;
    utterance.onerror = finish;
    this.current = utterance;
    this.onSpeakingChange?.(true);
    try {
      // A paused synth accepts speak() and then says nothing at all.
      window.speechSynthesis.resume?.();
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
