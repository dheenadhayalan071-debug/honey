import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boot } from './components/Boot';
import { Composer } from './components/Composer';
import { DigestPlayer, type DigestView } from './components/DigestPlayer';
import { Deck } from './components/Deck';
import { GearIcon, GridIcon, HexGlyph, PowerIcon, SunriseIcon } from './components/Icons';
import { Reactor } from './components/Reactor';
import { SettingsPanel } from './components/SettingsPanel';
import { Transcript } from './components/Transcript';
import { deleteHistory, fetchConfig, fetchHistory, streamChat } from './lib/api';
import { buzz, cues, unlockAudio } from './lib/audio';
import { digestToMessage, isBriefingIntent, loadDigest } from './lib/digest';
import { extractResearchQuery } from './lib/openjarvis';
import { streamResearch } from './lib/openjarvis';
import { englishVoices, Speaker, speechSupported, synthSupported, VoiceLink } from './lib/speech';
import { clearLog, hasBooted, loadLog, loadSettings, markBooted, saveLog, saveSettings, uid } from './lib/storage';
import type { Action, HudState, Message, ServerConfig, Settings, Timer } from './lib/types';

interface Toast {
  id: string;
  text: string;
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [messages, setMessages] = useState<Message[]>(loadLog);
  const [hud, setHud] = useState<HudState>('idle');
  const [interim, setInterim] = useState('');
  const [micLive, setMicLive] = useState(false);
  const [lastVoiceError, setLastVoiceError] = useState('');
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [timers, setTimers] = useState<Timer[]>([]);
  const [now, setNow] = useState(Date.now());
  const [booted, setBooted] = useState<boolean>(hasBooted);
  const [brainLabel, setBrainLabel] = useState('Honey Core');
  const [fx, setFx] = useState<string | null>(null);
  const [installEvent, setInstallEvent] = useState<any>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [digest, setDigest] = useState<DigestView | null>(null);

  const settingsRef = useRef(settings);
  const configRef = useRef(config);
  const voiceRef = useRef<VoiceLink | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const settingsOpenRef = useRef(false);
  type SendOptions = { viaVoice?: boolean; skipIntents?: boolean; display?: string };
  const sendRef = useRef<(text: string, opts?: SendOptions) => void>(() => {});
  const resumeWakeRef = useRef<() => void>(() => {});
  /** True while the last thing the user did was speak, not type. */
  const conversationTurnRef = useRef(false);
  const batteryRef = useRef<number | null>(null);
  const fxTimer = useRef<number | null>(null);
  const digestUrlRef = useRef<string | null>(null);
  const digestAbortRef = useRef<AbortController | null>(null);

  const wakeWord = config?.wakeWord || 'honey';
  const voiceReady = useMemo(() => speechSupported(), []);

  /* ------------------------------------------------------------- persist */

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  /**
   * Closing a sheet has to land the user back on the HUD. Two things make that
   * true on a phone: a real history entry for the open sheet (so Android's back
   * gesture closes it instead of leaving the app) and a single closeSheets()
   * that every close button and gesture funnels through.
   */
  const closeSheetsRef = useRef<() => void>(() => {});

  useEffect(() => {
    const anyOpen = settingsOpen || deckOpen;
    if (!anyOpen) return;
    if (!history.state?.honeySheet) history.pushState({ honeySheet: true }, '');
    const onPop = () => {
      setSettingsOpen(false);
      setDeckOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [settingsOpen, deckOpen]);

  useEffect(() => {
    const overlay = settingsOpen || deckOpen;
    settingsOpenRef.current = overlay;
    if (overlay) {
      voiceRef.current?.pause();
    } else {
      resumeWakeRef.current();
    }
  }, [settingsOpen, deckOpen]);

  useEffect(() => {
    saveLog(messages);
  }, [messages]);

  /* ----------------------------------------------------------- utilities */

  const addToast = useCallback((text: string) => {
    const id = uid('t');
    setToasts((prev) => [...prev.slice(-2), { id, text }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200);
  }, []);

  const flashFx = useCallback((name: string) => {
    setFx(name);
    if (fxTimer.current) window.clearTimeout(fxTimer.current);
    fxTimer.current = window.setTimeout(() => setFx(null), 2600);
  }, []);

  /**
   * Where the microphone goes when Honey stops talking. In conversation mode a
   * voice turn hands the mic straight back, so talking to it is a dialogue
   * instead of a sequence of taps; otherwise it falls back to the wake word.
   */
  const resumeWake = useCallback(() => {
    const link = voiceRef.current;
    if (!link?.supported) return;
    const s = settingsRef.current;
    if (settingsOpenRef.current || speakerRef.current?.speaking) return;
    if (link.activeMode !== 'off') return;

    if (s.conversation && conversationTurnRef.current) {
      if (link.startDictation(20_000)) {
        setHud('listening');
        return;
      }
    }
    if (s.wakeEnabled) link.startWake(configRef.current?.wakeWord || 'honey');
  }, []);
  resumeWakeRef.current = resumeWake;

  /* -------------------------------------------------------------- speaker */

  useEffect(() => {
    if (!synthSupported()) return;
    const speaker = new Speaker((speaking) => {
      if (speaking) {
        voiceRef.current?.pause();
        setHud('speaking');
      } else {
        setHud((current) => (current === 'speaking' ? 'idle' : current));
        window.setTimeout(() => resumeWakeRef.current(), 420);
      }
    });
    speakerRef.current = speaker;
    setVoices(englishVoices());
    window.setTimeout(() => {
      setVoices(englishVoices());
      if (settingsRef.current.voiceURI) speaker.setVoice(settingsRef.current.voiceURI);
    }, 400);
    const onVoices = () => setVoices(englishVoices());
    window.speechSynthesis?.addEventListener?.('voiceschanged', onVoices);
    return () => {
      speaker.cancel();
      window.speechSynthesis?.removeEventListener?.('voiceschanged', onVoices);
      speakerRef.current = null;
    };
  }, []);

  useEffect(() => {
    speakerRef.current?.setVoice(settings.voiceURI);
    speakerRef.current?.setRate(settings.rate);
  }, [settings.voiceURI, settings.rate]);

  /* ---------------------------------------------------------------- voice */

  useEffect(() => {
    if (!speechSupported()) return;
    const link = new VoiceLink({
      onInterim: (text) => setInterim(text),
      onWake: () => {
        // No chime here: a beep with no listening behind it is exactly what
        // made this feel haunted. A short haptic + the HUD says "go ahead".
        buzz(14);
        setInterim('');
        setHud('listening');
      },
      onCommand: (text) => {
        setInterim('');
        sendRef.current(text);
      },
      onUtterance: (text) => {
        setInterim('');
        sendRef.current(text);
      },
      onError: (code) => {
        setLastVoiceError(code);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          // Before the page has been touched the browser refuses the mic by
          // design. That is not a permission problem, so say nothing and let the
          // first-touch armer try again.
          if (!(navigator as any).userActivation?.hasBeenActive) return;
          addToast('Microphone blocked — tap the padlock in the address bar → Microphone → Allow, then tap wake');
        } else if (code === 'network') {
          addToast('Speech service unreachable — Chrome sends audio to Google; check the connection');
        } else if (code === 'audio-capture') {
          addToast('The microphone is held by another app — close it and tap wake');
        } else if (code === 'start-failed') {
          addToast('The mic did not open — tap once anywhere on the page');
        } else if (code !== 'no-speech' && code !== 'aborted') {
          addToast(`Voice: ${code}`);
        }
      },
      onEngine: (alive) => setMicLive(alive),
      onListeningChange: (listening) => {
        if (listening) {
          setHud('listening');
          return;
        }
        setHud((current) => (current === 'listening' ? 'idle' : current));
        // A dictation window that ends without a command (or after one) must
        // leave the wake word armed again. Otherwise the mic stays shut and
        // "honey" is dead until the reactor is tapped — which is exactly the
        // behaviour that made this feel broken.
        window.setTimeout(() => {
          const link = voiceRef.current;
          if (!link?.supported || link.listening) return;
          if (!settingsRef.current.wakeEnabled || settingsOpenRef.current) return;
          if (busyRef.current || speakerRef.current?.speaking) return;
          link.startWake(configRef.current?.wakeWord || 'honey');
        }, 600);
      },
    });
    voiceRef.current = link;
    return () => {
      link.stop();
      voiceRef.current = null;
    };
  }, [addToast]);

  useEffect(() => {
    const link = voiceRef.current;
    if (!link?.supported) return;
    if (settings.wakeEnabled && !settingsOpen && !deckOpen) {
      link.startWake(wakeWord);
    } else if (!settings.wakeEnabled) {
      link.stopDictation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.wakeEnabled]);

  /**
   * Browsers will not open the microphone until the page has been touched, and
   * that is the only reason the mic had to be tapped by hand. So: the first
   * touch anywhere — a scroll, a tile, the composer — arms the wake word. No
   * hunt for the right button, no "hold the mic and say honey".
   */
  useEffect(() => {
    const arm = () => {
      const link = voiceRef.current;
      const s = settingsRef.current;
      if (!link?.supported || !s.wakeEnabled) return;
      if (settingsOpenRef.current || link.listening) return;
      link.startWake(configRef.current?.wakeWord || 'honey');
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, arm, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', arm);
    return () => {
      events.forEach((name) => window.removeEventListener(name, arm, { capture: true }));
      document.removeEventListener('visibilitychange', arm);
    };
  }, []);

  useEffect(() => {
    /* Browsers stop the microphone when the screen sleeps, so while wake is
       armed we hold a screen wake lock. It is the difference between "listening
       all day" and "listening until the phone locks in 30 seconds". */
    let sentinel: any = null;
    let cancelled = false;

    const acquire = async () => {
      if (!settings.wakeEnabled || document.hidden) return;
      const api = (navigator as any).wakeLock;
      if (!api?.request || sentinel) return;
      try {
        sentinel = await api.request('screen');
        if (cancelled) sentinel?.release?.();
        sentinel.addEventListener?.('release', () => {
          sentinel = null;
        });
      } catch {
        /* not granted — the mic still works while the screen is on */
      }
    };

    void acquire();
    const onVis = () => {
      if (document.hidden) {
        sentinel?.release?.();
        sentinel = null;
      } else {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      sentinel?.release?.();
      sentinel = null;
    };
  }, [settings.wakeEnabled]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) voiceRef.current?.pause();
      else resumeWakeRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  /* ---------------------------------------------------------------- boot */

  useEffect(() => {
    fetchConfig()
      .then((data) => {
        setConfig(data);
        if (data.serverBrain.available) setBrainLabel(data.serverBrain.provider || 'server brain');
        else setBrainLabel('Honey Core');
      })
      .catch(() => setConfig(null));
  }, []);

  useEffect(() => {
    if (!config?.sync) return;
    let cancelled = false;
    fetchHistory(settingsRef.current.sessionId, settingsRef.current.accessToken).then((data) => {
      if (cancelled || !data?.messages?.length) return;
      setMessages((prev) => {
        if (prev.length) return prev;
        return data.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-40)
          .map((m) => ({
            id: uid('h'),
            role: m.role as Message['role'],
            text: m.content,
            at: new Date(m.created_at).getTime() || Date.now(),
            brain: 'synced',
          }));
      });
    });
    return () => {
      cancelled = true;
    };
  }, [config?.sync]);

  /* -------------------------------------------------------------- actions */

  const addTimer = useCallback((seconds: number, label?: string) => {
    const timer: Timer = {
      id: uid('t'),
      label: label || `${Math.round(seconds / 60) || seconds} ${seconds >= 60 ? 'min' : 'sec'}`,
      endsAt: Date.now() + Math.max(1, seconds) * 1000,
    };
    setTimers((prev) => [...prev, timer]);
    addToast(`Timer set · ${timer.label}`);
  }, [addToast]);

  const runAction = useCallback(
    (action: Action) => {
      switch (action.type) {
        case 'timer':
          addTimer(action.seconds, action.label);
          break;
        case 'note':
          setSettings((prev) => ({ ...prev, notes: [...prev.notes, action.text].slice(-100) }));
          addToast('Note filed');
          cues.done();
          break;
        case 'remember':
          setSettings((prev) => ({
            ...prev,
            memory: [...prev.memory, `${action.key}: ${action.value}`].slice(-50),
          }));
          addToast('Remembered');
          break;
        case 'clearNotes':
          setSettings((prev) => ({ ...prev, notes: [] }));
          addToast('Notes wiped');
          break;
        case 'open':
          addToast(`Opening ${action.label || action.url}`);
          window.open(action.url, '_blank', 'noopener,noreferrer');
          break;
        case 'fx':
          flashFx(action.name);
          if (action.name === 'houseparty') addToast('House Party Protocol engaged');
          break;
        default:
          break;
      }
    },
    [addTimer, addToast, flashFx],
  );

  /* -------------------------------------------------------------- digest */

  const closeDigest = useCallback(() => {
    digestAbortRef.current?.abort();
    digestAbortRef.current = null;
    setDigest(null);
    if (digestUrlRef.current) {
      URL.revokeObjectURL(digestUrlRef.current);
      digestUrlRef.current = null;
    }
    window.setTimeout(() => resumeWakeRef.current(), 300);
  }, []);

  const runDigest = useCallback(
    async ({ force = false, viaVoice = false }: { force?: boolean; viaVoice?: boolean } = {}) => {
      digestAbortRef.current?.abort();
      const controller = new AbortController();
      digestAbortRef.current = controller;
      const s = settingsRef.current;

      speakerRef.current?.cancel();
      voiceRef.current?.pause();
      unlockAudio();
      setDigest({ status: 'loading', startedAt: Date.now() });
      cues.wake();

      try {
        const result = await loadDigest({
          brain: s.brain,
          accessToken: s.accessToken,
          force,
          signal: controller.signal,
        });

        const text = digestToMessage(result.meta);
        setMessages((prev) => [
          ...prev,
          {
            id: uid('a'),
            role: 'assistant',
            text,
            at: Date.now(),
            brain: 'briefing',
            model: result.meta.model_used || null,
          },
        ]);

        let url: string | null = null;
        if (result.audio && result.audio.size > 0) {
          url = URL.createObjectURL(result.audio);
          if (digestUrlRef.current) URL.revokeObjectURL(digestUrlRef.current);
          digestUrlRef.current = url;
        }

        setDigest({ status: 'ready', startedAt: Date.now(), meta: result.meta, audioUrl: url });

        if (!url) {
          addToast('Briefing ready — the brain had no audio');
          if (viaVoice && s.ttsEnabled && speakerRef.current) {
            speakerRef.current.enqueue(text.replace(/\s+/g, ' ').slice(0, 900));
          }
        }
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
        const message = String(error?.message || '');
        // OpenJarvis ships the briefing agent; without it the old code showed a
        // dead end. Any linked brain can write a briefing, so use it.
        if (/openjarvis/i.test(message) && s.brain.provider !== 'demo') {
          setDigest(null);
          addToast('OpenJarvis is not linked — writing the briefing with your brain');
          sendRef.current(
            "Write my morning briefing. Open with today's date and the exact current time in my timezone. Skip weather — you cannot see it, so do not invent it. Then anything in my notes that needs attention, then three short concrete things worth doing today. Plain spoken sentences, no markdown, no bullet lists, six sentences at most.",
            { viaVoice: true, skipIntents: true, display: 'Morning briefing' },
          );
          return;
        }
        setDigest({
          status: 'error',
          startedAt: Date.now(),
          error: message || 'Could not assemble the briefing.',
        });
        cues.error();
        buzz([14, 40, 14]);
      }
    },
    [addToast],
  );

  const onDigestPlaying = useCallback((playing: boolean) => {
    if (playing) {
      speakerRef.current?.cancel();
      voiceRef.current?.pause();
      setHud('speaking');
    } else {
      setHud((current) => (current === 'speaking' ? 'idle' : current));
      window.setTimeout(() => resumeWakeRef.current(), 700);
    }
  }, []);

  const speakDigest = useCallback(() => {
    if (!digest) return;
    const text = digestToMessage(digest.meta || {});
    if (!text) return;
    unlockAudio();
    speakerRef.current?.prime();
    speakerRef.current?.speakNow(text.replace(/\s+/g, ' ').slice(0, 1200));
  }, [digest]);

  /* ------------------------------------------------------------- research */

  const runResearch = useCallback(
    async (query: string, rawInput: string, viaVoice = false) => {
      if (busyRef.current) return;
      const s = settingsRef.current;

      unlockAudio();
      speakerRef.current?.prime();
      speakerRef.current?.cancel();
      voiceRef.current?.pause();

      const assistantId = uid('a');
      const progressId = uid('p');
      setMessages((prev) => [
        ...prev,
        { id: uid('u'), role: 'user', text: rawInput, at: Date.now() },
        { id: progressId, role: 'system', text: `Researching “${query}” — planning searches…`, at: Date.now() },
        { id: assistantId, role: 'assistant', text: '', at: Date.now(), pending: true, brain: 'deep_research' },
      ]);
      setInterim('');
      setBusy(true);
      setHud('thinking');
      cues.send();
      buzz(9);

      const controller = new AbortController();
      abortRef.current = controller;

      let synthesis = '';
      let speakBuffer = '';
      let failure: string | null = null;

      const patch = (value: Partial<Message>) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, ...value } : m)));
      const patchProgress = (text: string) =>
        setMessages((prev) => prev.map((m) => (m.id === progressId ? { ...m, text } : m)));

      const flushSpeech = () => {
        if (!settingsRef.current.ttsEnabled || !speakerRef.current) return;
        const match = speakBuffer.match(/^([\s\S]{0,240}?[.!?…])(\s|$)/);
        if (!match) return;
        const sentence = match[1].trim();
        speakBuffer = speakBuffer.slice(match[0].length);
        if (sentence) speakerRef.current.enqueue(sentence);
      };

      try {
        const result = await streamResearch({
          query,
          auth: { brain: s.brain, accessToken: s.accessToken },
          signal: controller.signal,
          handlers: {
            onSearchCall: () => patchProgress(`Researching “${query}” — searching the knowledge store…`),
            onSearchResult: (hits, titles) =>
              patchProgress(
                `Researching “${query}” — ${hits || 'a few'} sources${
                  titles.length ? ` · ${titles.slice(0, 3).join(' · ')}` : ''
                }`,
              ),
            onSynthesis: (chunk) => {
              synthesis += chunk;
              speakBuffer += chunk;
              patch({ text: synthesis, pending: true });
              flushSpeech();
            },
            onSources: (sources) =>
              patchProgress(`Research complete — ${sources.length} source${sources.length === 1 ? '' : 's'}`),
            onError: (message) => {
              failure = message;
            },
          },
        });

        const final = (result.text || synthesis).trim();
        if (!final && (failure || result.error)) throw new Error(failure || result.error || 'Research failed.');
        patch({
          text: final || 'The research agent returned nothing for that topic.',
          pending: false,
          brain: `deep_research${result.sources.length ? ` · ${result.sources.length} sources` : ''}`,
        });
        if (!result.sources.length) patchProgress('Research complete');
        if (failure || result.error) patchProgress(`Research incomplete — ${failure || result.error}`);

        if (settingsRef.current.ttsEnabled && speakerRef.current) {
          const tail = speakBuffer.trim();
          speakBuffer = '';
          if (tail) speakerRef.current.enqueue(tail);
          else if (viaVoice && final) speakerRef.current.enqueue(final.replace(/\s+/g, ' ').slice(0, 900));
        }
        setHud(speakerRef.current?.speaking ? 'speaking' : 'idle');
      } catch (error: any) {
        if (error?.name === 'AbortError') {
          patch({ pending: false, text: synthesis || '(research interrupted)' });
          setMessages((prev) => prev.filter((m) => m.id !== progressId));
        } else {
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== assistantId),
            { id: progressId, role: 'system' as const, text: `Deep research unavailable — ${error?.message || 'no link.'}`, at: Date.now(), error: true },
          ].filter((m, index, all) => all.findIndex((x) => x.id === m.id) === index));
          setHud('error');
          cues.error();
          buzz([16, 40, 16]);
          window.setTimeout(() => setHud('idle'), 2600);
        }
      } finally {
        abortRef.current = null;
        setBusy(false);
        if (!speakerRef.current?.speaking) {
          window.setTimeout(() => resumeWakeRef.current(), 900);
        }
      }
    },
    [],
  );

  /* ----------------------------------------------------------------- send */

  const send = useCallback(
    async (
      raw: string,
      opts: { viaVoice?: boolean; skipIntents?: boolean; display?: string } = {},
    ) => {
      const text = raw.trim();
      if (!text) return;
      if (busyRef.current) {
        // Talking over Honey interrupts it, the way a person would.
        abortRef.current?.abort();
        abortRef.current = null;
        speakerRef.current?.cancel();
        setBusy(false);
        // Drop the half-written answer; the new turn replaces it.
        setMessages((prev) =>
          prev.filter((message) => !(message.role === 'assistant' && message.pending && !message.text)),
        );
        addToast('Interrupted');
      }
      const display = opts.display ?? text;
      // Remember how this turn started: spoken turns hand the mic back when the
      // reply ends, typed ones do not.
      conversationTurnRef.current = Boolean(opts.viaVoice);

      if (!opts.skipIntents && isBriefingIntent(text)) {
        setMessages((prev) => [...prev, { id: uid('u'), role: 'user', text, at: Date.now() }]);
        void runDigest({ force: false, viaVoice: Boolean(opts.viaVoice) });
        return;
      }

      const researchQuery = opts.skipIntents ? null : extractResearchQuery(text);
      if (researchQuery) {
        void runResearch(researchQuery, text, Boolean(opts.viaVoice));
        return;
      }

      unlockAudio();
      speakerRef.current?.prime();
      speakerRef.current?.cancel();
      voiceRef.current?.pause();

      const s = settingsRef.current;
      const assistantId = uid('a');
      setMessages((prev) => [
        ...prev,
        { id: uid('u'), role: 'user', text: display, at: Date.now() },
        { id: assistantId, role: 'assistant', text: '', at: Date.now(), pending: true },
      ]);
      setInterim('');
      setBusy(true);
      setHud('thinking');
      cues.send();
      buzz(9);

      const controller = new AbortController();
      abortRef.current = controller;

      // Hard stop for a brain that accepts the request and then goes quiet.
      // Without this the bubble spins forever and "computing…" becomes a lie.
      let timedOut = false;
      const watchdog = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 110_000);

      let accumulated = '';
      let speakBuffer = '';
      let model: string | null = null;
      let provider = 'demo';

      const patch = (value: Partial<Message>) => {
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, ...value } : m)));
      };

      const flushSpeech = () => {
        if (!settingsRef.current.ttsEnabled || !speakerRef.current) return;
        const match = speakBuffer.match(/^([\s\S]{0,240}?[.!?…])(\s|$)/);
        if (!match) return;
        const sentence = match[1].trim();
        speakBuffer = speakBuffer.slice(match[0].length);
        if (sentence) speakerRef.current.enqueue(sentence);
      };

      try {
        await streamChat({
          messages: [...messages, { id: 'pending', role: 'user', text, at: Date.now() }],
          brain: s.brain,
          accessToken: s.accessToken,
          sessionId: s.sessionId,
          signal: controller.signal,
          context: {
            address: s.address || 'sir',
            localTime: new Date().toISOString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            platform: (navigator as any).userAgentData?.platform || navigator.platform || 'handset',
            network:
              (navigator as any).connection?.effectiveType || (navigator.onLine ? 'online' : 'offline'),
            battery: batteryRef.current,
            notes: s.notes,
            memory: s.memory,
          },
          onEvent: (event) => {
            switch (event.type) {
              case 'meta':
                provider = event.brain.provider;
                model = event.brain.model;
                setBrainLabel(event.brain.label || event.brain.provider);
                // Name the brain on the bubble while it is still thinking — the
                // caption used to say "honey core" for any pending reply.
                patch({ brain: event.brain.label || event.brain.provider, model: event.brain.model });
                break;
              case 'status':
                addToast(
                  event.note ||
                    (event.seconds
                      ? `Still working — the model has not started speaking yet (${event.seconds}s)`
                      : 'Still working…'),
                );
                break;
              case 'delta': {
                accumulated += event.text;
                speakBuffer += event.text;
                patch({ text: accumulated, pending: true });
                flushSpeech();
                break;
              }
              case 'action':
                runAction(event.action);
                break;
              case 'error':
                setMessages((prev) => [
                  ...prev,
                  {
                    id: uid('s'),
                    role: 'system',
                    text: `${event.provider || 'brain'} unreachable — ${event.message}`,
                    at: Date.now(),
                    error: true,
                  },
                ]);
                cues.error();
                break;
              case 'done': {
                const finalText = (event.text || accumulated).trim();
                patch({ text: finalText, pending: false, brain: event.brain, model: event.model });
                accumulated = finalText;
                break;
              }
              default:
                break;
            }
          },
        });

        if (settingsRef.current.ttsEnabled && speakerRef.current) {
          const tail = speakBuffer.trim();
          speakBuffer = '';
          if (tail) speakerRef.current.enqueue(tail);
        }

        patch({ pending: false, brain: provider === 'demo' ? 'honey core' : provider, model });
        setHud(speakerRef.current?.speaking ? 'speaking' : 'idle');
      } catch (error: any) {
        if (timedOut) {
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== assistantId),
            {
              id: uid('s'),
              role: 'system',
              text:
                'The brain went quiet for almost two minutes. Open Settings → Test link, and pin a fast model — claude-sonnet-4.5 answers in about a second, where a reasoning model can sit silent for a minute.',
              at: Date.now(),
              error: true,
            },
          ]);
          setHud('error');
          cues.error();
          window.setTimeout(() => setHud('idle'), 2600);
        } else if (error?.name === 'AbortError') {
          patch({ pending: false, text: accumulated || '(interrupted)' });
        } else {
          const reason = error?.message || 'Link failure. Is Honey Core running?';
          // A locked server is not a failure to shrug at: open the one screen
          // that fixes it.
          if (/locked|access token/i.test(reason)) {
            setSettingsOpen(true);
            addToast('This server wants a token — paste it under Access token');
          }
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== assistantId),
            {
              id: uid('s'),
              role: 'system',
              text: reason,
              at: Date.now(),
              error: true,
            },
          ]);
          setHud('error');
          cues.error();
          buzz([16, 40, 16]);
          window.setTimeout(() => setHud('idle'), 2600);
        }
      } finally {
        window.clearTimeout(watchdog);
        abortRef.current = null;
        setBusy(false);
        if (!speakerRef.current?.speaking) {
          window.setTimeout(() => resumeWakeRef.current(), 900);
        }
      }
    },
    [messages, runAction, runDigest, runResearch],
  );

  closeSheetsRef.current = () => {
    setSettingsOpen(false);
    setDeckOpen(false);
    // Drop the synthetic history entry so one back gesture does not land on a
    // sheet that is already closed.
    if (history.state?.honeySheet) history.back();
  };

  sendRef.current = (text: string, opts?: SendOptions) => {
    void send(text, { viaVoice: true, ...opts });
  };

  /* -------------------------------------------------------------- mic UI */

  const toggleMic = useCallback(() => {
    unlockAudio();
    speakerRef.current?.prime();
    if (speakerRef.current?.speaking) {
      speakerRef.current.cancel();
      setHud('idle');
      return;
    }
    const link = voiceRef.current;
    if (!link) {
      addToast('No voice engine in this browser — type instead');
      return;
    }
    if (!link.supported) {
      addToast('Speech input needs Chrome, Edge or Android — typing still works');
      return;
    }
    if (busyRef.current) {
      abortRef.current?.abort();
      addToast('Interrupted');
      return;
    }

    if (link.activeMode === 'dictate') {
      link.stopDictation();
      setHud('idle');
      return;
    }
    cues.wake();
    buzz(14);
    link.startDictation();
    setHud('listening');
  }, [addToast]);

  const stopSpeaking = useCallback(() => {
    speakerRef.current?.cancel();
    setHud('idle');
    window.setTimeout(() => resumeWakeRef.current(), 300);
  }, []);

  const toggleWake = useCallback(() => {
    unlockAudio();
    const next = !settingsRef.current.wakeEnabled;
    setSettings((prev) => ({ ...prev, wakeEnabled: next }));
    addToast(next ? `Wake word armed — say “${wakeWord}”` : 'Wake word disarmed');
    if (next && !speechSupported()) addToast('This browser cannot listen; try Chrome on Android');
  }, [addToast, wakeWord]);

  /* -------------------------------------------------------------- timers */

  useEffect(() => {
    if (!timers.some((t) => !t.done)) return;
    const interval = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [timers]);

  useEffect(() => {
    const due = timers.filter((t) => !t.done && t.endsAt <= now);
    if (!due.length) return;
    setTimers((prev) => prev.map((t) => (due.some((d) => d.id === t.id) ? { ...t, done: true } : t)));
    cues.alarm();
    buzz([60, 80, 60, 80, 120]);
    addToast('⏱ Timer complete');
    if (settingsRef.current.ttsEnabled && speakerRef.current) {
      speakerRef.current.enqueue(`Timer complete, ${settingsRef.current.address || 'sir'}.`);
    }
    const ids = due.map((t) => t.id);
    window.setTimeout(() => setTimers((prev) => prev.filter((t) => !ids.includes(t.id))), 20_000);
  }, [now, timers, addToast]);

  /* ---------------------------------------------------------- misc hooks */

  useEffect(() => {
    const nav = navigator as any;
    if (nav.getBattery) {
      nav.getBattery().then((battery: any) => {
        batteryRef.current = Math.round(battery.level * 100);
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const handler = (event: any) => {
      event.preventDefault();
      setInstallEvent(event);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      digestAbortRef.current?.abort();
      voiceRef.current?.stop();
      speakerRef.current?.cancel();
      if (digestUrlRef.current) URL.revokeObjectURL(digestUrlRef.current);
    },
    [],
  );

  /* ------------------------------------------------------------- render */

  const onInstall = useCallback(async () => {
    if (!installEvent) return;
    installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice?.outcome === 'accepted') addToast('Honey installed');
    setInstallEvent(null);
  }, [installEvent, addToast]);

  const clearConversation = useCallback(() => {
    abortRef.current?.abort();
    speakerRef.current?.cancel();
    setMessages([]);
    clearLog();
    if (config?.sync) void deleteHistory(settingsRef.current.sessionId, settingsRef.current.accessToken);
    addToast('Conversation cleared');
  }, [addToast, config?.sync]);

  const hint = busy
    ? 'Hold tight'
    : hud === 'listening'
      ? 'Pause to send · or tap send'
      : settings.conversation && voiceReady
        ? 'Talk, pause, and it answers out loud'
        : settings.wakeEnabled
          ? `Say “${wakeWord}” or tap the reactor`
          : voiceReady
            ? 'Tap the reactor to speak'
            : 'Type your command';

  const brainChoice = settings.brain.provider;
  const linked =
    Boolean(config?.serverBrain.available) || Boolean(brainChoice && brainChoice !== 'demo');
  const wakeOn = settings.wakeEnabled;

  return (
    <div className="app">
      <div className="bg-grid" aria-hidden />
      <div className={`reactor-zone-aura ${fx ? 'fx' : ''}`} aria-hidden />

      <div className="bg-vignette" aria-hidden />

      <header className="hud-head">
        <div className="brand">
          <div className="brand-mark">
            <HexGlyph className="glyph" />
            <span className="brand-word">Honey</span>
          </div>
          <div className="brand-sub">personal assistant</div>
        </div>
        <div className="head-right">
          <button
            type="button"
            className={`icon-btn wake ${wakeOn ? 'on' : ''}`}
            onClick={toggleWake}
            aria-pressed={wakeOn}
            aria-label={wakeOn ? `Wake word armed — listening for “${wakeWord}”` : 'Arm wake word'}
            title={wakeOn ? `Listening for “${wakeWord}”` : 'Wake word off'}
          >
            <PowerIcon />
          </button>
          <button type="button" className="icon-btn head-deck" onClick={() => setDeckOpen(true)} aria-label="Command deck">
            <GridIcon size={19} />
          </button>
          <button
            type="button"
            className="icon-btn head-briefing"
            onClick={() => void runDigest({ force: false })}
            aria-label="Morning briefing"
            title="Morning briefing"
          >
            <SunriseIcon size={19} />
          </button>
          <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <GearIcon />
          </button>
        </div>
      </header>

      <div className="status-rail" aria-label="Link status">
        <span className={`rail-item ${linked ? 'is-live' : 'is-off'}`}>
          <i className="dot" />
          {linked ? 'linked' : 'offline'}
        </span>
        <span className="rail-item rail-brain">{brainLabel}</span>
        {config?.serverBrain?.model && config.serverBrain.model !== 'auto' ? (
          <span className="rail-item rail-model">{config.serverBrain.model}</span>
        ) : null}
        <span className="rail-spacer" />
        <button
          type="button"
          className={`rail-item rail-wake ${wakeOn ? 'is-live' : ''}`}
          onClick={() => {
            if (!voiceReady) {
              addToast('This browser has no voice engine — Chrome or Edge on Android can listen');
              return;
            }
            setSettings((prev) => ({ ...prev, wakeEnabled: !prev.wakeEnabled }));
            if (!wakeOn) {
              // The tap itself is the gesture the browser needs; arm inside it.
              voiceRef.current?.startWake(wakeWord);
              addToast(`Mic open — just say “${wakeWord}”`);
            }
          }}
          aria-pressed={wakeOn}
          aria-label={wakeOn ? 'Wake word armed — tap to disarm' : 'Arm the wake word'}
        >
          <i className="dot" />
          {wakeOn ? (micLive ? 'wake armed' : 'wake waiting · tap') : 'wake off · tap to arm'}
        </button>
      </div>

      <main className="stage">
        <div style={{ paddingTop: 4 }}>
          <Reactor
            state={hud}
            onClick={toggleMic}
            compact={messages.length > 0}
            label={
              settings.wakeEnabled
                ? `Tap reactor · say “${wakeWord}”`
                : voiceReady
                  ? `Tap reactor to talk · ${wakeWord} is off`
                  : 'Tap reactor to talk'
            }
          />
        </div>

        <Transcript
          messages={messages}
          busy={busy}
          interim={interim}
          onQuick={(text) => void send(text)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenDeck={() => setDeckOpen(true)}
          wakeWord={wakeWord}
          voiceSupported={voiceReady}
          address={settings.address || 'sir'}
        />
      </main>

      {timers.length > 0 && (
        <div className="timer-strip">
          {timers.map((timer) => {
            const remaining = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
            return (
              <span key={timer.id} className={`timer-pill ${timer.done ? 'done' : ''}`}>
                {timer.done ? '◉ Complete' : `⏱ ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}
                <span style={{ opacity: 0.6 }}>{timer.label}</span>
                <button
                  type="button"
                  aria-label="Dismiss timer"
                  onClick={() => setTimers((prev) => prev.filter((t) => t.id !== timer.id))}
                >
                  ✕
                </button>
              </span>
            );
          })}
        </div>
      )}

      {digest && (
        <div className="digest-dock">
          <DigestPlayer
            view={digest}
            onClose={closeDigest}
            onRetry={() => void runDigest({ force: true })}
            onSpeakText={speakDigest}
            onPlayingChange={onDigestPlaying}
          />
        </div>
      )}

      <Composer
        onSend={(text) => void send(text)}
        onMic={toggleMic}
        onStop={stopSpeaking}
        listening={hud === 'listening'}
        speaking={hud === 'speaking'}
        busy={busy}
        ttsEnabled={settings.ttsEnabled}
        onToggleTts={() => setSettings((prev) => ({ ...prev, ttsEnabled: !prev.ttsEnabled }))}
        hint={hint}
        onSendNow={() => {
          const link = voiceRef.current;
          if (!link || link.activeMode !== 'dictate') return;
          if (!link.sendNow()) link.stopDictation();
        }}
      />

      <Deck
        open={deckOpen}
        onClose={() => closeSheetsRef.current()}
        settings={settings}
        config={config}
        onResearch={(topic) => void send(`research ${topic}`)}
        onBriefing={() => void runDigest({ force: false })}
        onOpenSettings={() => {
          setDeckOpen(false);
          setSettingsOpen(true);
        }}
      />

      <SettingsPanel
        open={settingsOpen}
        onClose={() => closeSheetsRef.current()}
        settings={settings}
        update={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        config={config}
        voices={voices}
        speechReady={voiceReady}
        micLive={micLive}
        lastVoiceError={lastVoiceError}
        onTestVoice={() => {
          unlockAudio();
          speakerRef.current?.prime();
          speakerRef.current?.speakNow(
            `All systems nominal, ${settings.address || 'sir'}. Voice link is live and the reactor is holding steady.`,
          );
        }}
        onClearConversation={clearConversation}
        onForgetNotes={() => {
          setSettings((prev) => ({ ...prev, notes: [], memory: [] }));
          addToast('Memory wiped');
        }}
        canInstall={Boolean(installEvent)}
        onInstall={() => void onInstall()}
      />

      <div className="toasts">
        {toasts.map((toast) => (
          <div className="toast" key={toast.id}>
            {toast.text}
          </div>
        ))}
      </div>

      {!booted && (
        <Boot
          linked={linked}
          brainLabel={brainLabel}
          wakeWord={wakeWord}
          onDone={() => {
            markBooted();
            setBooted(true);
          }}
        />
      )}
    </div>
  );
}
