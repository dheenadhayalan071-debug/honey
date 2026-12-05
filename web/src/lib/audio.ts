/** Tiny WebAudio cues so Honey feels physical. No assets, no downloads. */

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Call on the first user gesture to unlock audio on iOS. */
export function unlockAudio() {
  const audio = context();
  if (!audio) return;
  const buffer = audio.createBuffer(1, 1, 22050);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.start(0);
}

function tone(freq: number, start: number, duration: number, gain = 0.06, type: OscillatorType = 'sine') {
  const audio = context();
  if (!audio) return;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audio.currentTime + start);
  amp.gain.setValueAtTime(0, audio.currentTime + start);
  amp.gain.linearRampToValueAtTime(gain, audio.currentTime + start + 0.02);
  amp.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + start + duration);
  osc.connect(amp).connect(audio.destination);
  osc.start(audio.currentTime + start);
  osc.stop(audio.currentTime + start + duration + 0.02);
}

export const cues = {
  wake() {
    tone(880, 0, 0.16, 0.05, 'sine');
    tone(1320, 0.08, 0.22, 0.04, 'sine');
  },
  send() {
    tone(520, 0, 0.09, 0.04, 'triangle');
    tone(780, 0.05, 0.12, 0.03, 'triangle');
  },
  done() {
    tone(660, 0, 0.1, 0.04, 'sine');
    tone(990, 0.09, 0.14, 0.035, 'sine');
    tone(1320, 0.18, 0.22, 0.03, 'sine');
  },
  error() {
    tone(220, 0, 0.18, 0.06, 'sawtooth');
    tone(160, 0.12, 0.26, 0.05, 'sawtooth');
  },
  alarm() {
    for (let i = 0; i < 4; i += 1) tone(i % 2 ? 880 : 1180, i * 0.18, 0.16, 0.07, 'square');
  },
};

export function buzz(pattern: number | number[] = 12) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* ignore */
    }
  }
}
