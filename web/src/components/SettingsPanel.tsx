import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProviderSpec, ServerConfig, Settings } from '../lib/types';
import { type BrainDiagnosis, diagnoseBrain, testBrain } from '../lib/api';
import { BackIcon, CloseIcon, DownloadIcon, SpeakerIcon } from './Icons';

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  config: ServerConfig | null;
  voices: SpeechSynthesisVoice[];
  speechReady: boolean;
  micLive: boolean;
  lastVoiceError: string;
  onTestVoice: () => void;
  onClearConversation: () => void;
  onForgetNotes: () => void;
  canInstall: boolean;
  onInstall: () => void;
}

const FALLBACK_PROVIDERS: ProviderSpec[] = [
  { id: 'demo', label: 'Honey Core', hint: 'Offline. No key.' },
  { id: 'openjarvis', label: 'OpenJarvis', hint: 'Your own API', needsUrl: true },
  { id: 'openai', label: 'OpenAI', hint: 'sk-…' },
  { id: 'groq', label: 'Groq', hint: 'Fast, cheap' },
  { id: 'openrouter', label: 'OpenRouter', hint: 'Many models' },
  { id: 'gemini', label: 'Gemini', hint: 'Free tier' },
  { id: 'anthropic', label: 'Anthropic', hint: 'Claude' },
];

type TestState = { state: 'idle' | 'testing' | 'ok' | 'fail'; detail?: string; model?: string };

export function SettingsPanel({
  open,
  onClose,
  settings,
  update,
  config,
  voices,
  speechReady,
  micLive,
  lastVoiceError,
  onTestVoice,
  onClearConversation,
  onForgetNotes,
  canInstall,
  onInstall,
}: SettingsPanelProps) {
  const [test, setTest] = useState<TestState>({ state: 'idle' });
  const [diagnosis, setDiagnosis] = useState<BrainDiagnosis | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [micPermission, setMicPermission] = useState('');

  // Browsers expose the mic permission state without prompting, which is the
  // one fact that separates "the app is broken" from "the browser said no".
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const permissions = (navigator as any).permissions;
    if (!permissions?.query) return;
    permissions
      .query({ name: 'microphone' as any })
      .then((status: any) => {
        if (cancelled) return;
        setMicPermission(status.state);
        status.onchange = () => setMicPermission(status.state);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    setTest({ state: 'idle' });
  }, [settings.brain.provider, settings.brain.baseUrl, settings.brain.apiKey]);

  if (!open) return null;

  const nativeShell =
    typeof document !== 'undefined' && document.documentElement.dataset.honeyShell === 'native';
  const shellPlatform =
    (typeof document !== 'undefined' && document.documentElement.dataset.honeyShellPlatform) || 'device';

  const baseProviders = config?.providers?.length ? config.providers : FALLBACK_PROVIDERS;
  const providers = [
    {
      id: 'server',
      label: 'Server default',
      hint: config?.serverBrain.available
        ? `auto · ${config.serverBrain.provider || 'linked'}`
        : 'auto · offline core until you link one',
    },
    ...baseProviders,
  ];
  const spec = providers.find((p) => p.id === settings.brain.provider);
  const isDemo = settings.brain.provider === 'demo';
  const isServer = settings.brain.provider === 'server';
  const showUrl =
    !isDemo && !isServer && (spec?.needsUrl || settings.brain.provider === 'openjarvis' || settings.brain.provider === 'custom');

  const setBrain = (patch: Partial<Settings['brain']>) => update({ brain: { ...settings.brain, ...patch } });

  const chooseProvider = (provider: ProviderSpec) => {
    const id = provider.id === 'server' ? '' : provider.id;
    setBrain({
      provider: id,
      baseUrl: provider.id === 'demo' || provider.id === 'server' ? '' : provider.defaultUrl || (provider.id === settings.brain.provider ? settings.brain.baseUrl : ''),
      model: provider.id === 'demo' || provider.id === 'server' ? '' : settings.brain.provider === provider.id ? settings.brain.model : '',
    });
  };

  const runDiagnosis = async () => {
    setDiagnosing(true);
    setDiagnosis(null);
    try {
      setDiagnosis(await diagnoseBrain(settings.brain, settings.accessToken));
    } finally {
      setDiagnosing(false);
    }
  };

  const runTest = async () => {
    setTest({ state: 'testing' });
    const result = await testBrain(settings.brain, settings.accessToken);
    if (result.ok) {
      // Pin the model the router actually answered on. Until now a blank model
      // meant "detect on every request"; this makes the link concrete and stops
      // Settings claiming a provider without naming the model behind it.
      const resolved = result.model || settings.brain.model;
      if (result.model && result.model !== settings.brain.model) setBrain({ model: result.model });
      setTest({
        state: 'ok',
        detail: `${resolved || 'default model'} · ${result.latencyMs ?? 0}ms`,
        model: resolved,
      });
      return;
    }
    setTest({ state: 'fail', detail: result.detail });
  };

  return createPortal(
    <>
      <div className="scrim" onClick={onClose} role="presentation" />
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Honey settings">
        <div className="sheet-grip">
          <i />
        </div>
        <div className="sheet-head">
          <button type="button" className="sheet-back" onClick={onClose} aria-label="Back to Honey">
            <BackIcon />
            <span>Home</span>
          </button>
          <h2>Systems panel</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            <CloseIcon />
          </button>
        </div>

        <div className="sheet-body">
          {/* ------------------------------------------------------- brain */}
          <section className="section">
            <div className="section-title">Brain</div>
            <p className="hint" style={{ margin: 0 }}>
              Honey ships with an offline core. Point it at OpenJarvis for the real thing, or drop in a provider
              key. Keys stay on this phone and are relayed per request — never stored on the server.
            </p>
            {config?.serverBrain.available && (
              <div className="status-line ok">
                ◆ Server brain — {config.serverBrain.provider}
                {config.serverBrain.model ? ` · ${config.serverBrain.model}` : ' · model auto'}
                {config.serverBrain.keySource ? ` · key from ${config.serverBrain.keySource}` : ''}
              </div>
            )}
            <div className="provider-grid">
              {providers.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  className="provider"
                  aria-pressed={provider.id === 'server' ? settings.brain.provider === '' : settings.brain.provider === provider.id}
                  onClick={() => chooseProvider(provider)}
                >
                  {provider.label}
                  <small>{provider.hint || provider.id}</small>
                </button>
              ))}
            </div>

            {!isDemo && !isServer && (
              <>
                {showUrl && (
                  <div className="field">
                    <label htmlFor="brain-url">Endpoint</label>
                    <input
                      id="brain-url"
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="https://jarvis.yourdomain.com"
                      value={settings.brain.baseUrl}
                      onChange={(event) => setBrain({ baseUrl: event.target.value.trim() })}
                    />
                    <span className="hint">
                      For OpenJarvis this is the API server root, e.g. <code>https://my-jarvis.onrender.com</code>.
                      Model is auto-detected.
                    </span>
                  </div>
                )}
                <div className="field">
                  <label htmlFor="brain-key">API key {settings.brain.provider === 'openjarvis' ? '(OpenJarvis API key)' : ''}</label>
                  <input
                    id="brain-key"
                    type="password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={settings.brain.provider === 'openjarvis' ? 'OPENJARVIS_API_KEY' : 'sk-…'}
                    value={settings.brain.apiKey}
                    onChange={(event) => setBrain({ apiKey: event.target.value.trim() })}
                  />
                  {settings.brain.provider === 'openrouter' && (
                    <span className="hint">
                      Starts with <code>sk-or-</code> — mint one at openrouter.ai/keys. Leave Model blank and
                      Honey ranks the catalogue, answers on the strongest chat model, then pins it here.
                    </span>
                  )}
                  {settings.brain.provider === 'openai' && (
                    <span className="hint">
                      Starts with <code>sk-</code>. Set <code>OPENROUTER_API_KEY</code> on the server if you would
                      rather keep the key off this device.
                    </span>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="brain-model">Model</label>
                  <div className="field-inline">
                    <input
                      id="brain-model"
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="auto — best fast model"
                      value={settings.brain.model}
                      onChange={(event) => setBrain({ model: event.target.value.trim() })}
                    />
                    {settings.brain.model && (
                      <button type="button" className="btn ghost" onClick={() => setBrain({ model: '' })}>
                        Auto
                      </button>
                    )}
                  </div>
                  <span className="hint">
                    Leave blank (or tap Auto) to let Honey rank the catalogue — it picks a fast chat model. A pinned
                    reasoning model such as <code>openai/gpt-5</code> or <code>o3</code> can spend its whole token
                    budget thinking and answer with nothing.
                  </span>
                </div>

                <div className="btn-row">
                  <button className="btn accent" type="button" onClick={runTest} disabled={test.state === 'testing'}>
                    {test.state === 'testing' ? 'Linking…' : 'Test link'}
                  </button>
                  <button className="btn" type="button" onClick={runDiagnosis} disabled={diagnosing}>
                    {diagnosing ? 'Probing…' : 'Diagnose'}
                  </button>
                </div>
                {diagnosis && (
                  <div className="diagnosis" role="status">
                    <div className={`diagnosis-head ${diagnosis.ok ? 'ok' : 'bad'}`}>
                      {diagnosis.ok ? '● All probes passed' : '● Something is failing'}
                      {diagnosis.model ? ` · ${diagnosis.model}` : ''}
                      {typeof diagnosis.ms === 'number' ? ` · ${diagnosis.ms}ms` : ''}
                    </div>
                    <ul>
                      {diagnosis.steps.map((step) => (
                        <li key={step.name} className={step.ok ? 'ok' : 'bad'}>
                          <strong>{step.ok ? '✓' : '✗'} {step.name}</strong>
                          <span>{step.detail}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {test.state === 'ok' && (
                  <div className="status-line ok">
                    ● Linked — {test.detail}
                    {test.model && test.model === settings.brain.model ? ' · pinned' : ''}
                  </div>
                )}
                {test.state === 'fail' && <div className="status-line bad">● {test.detail || 'No answer from that endpoint.'}</div>}
              </>
            )}

            {isDemo && (
              <div className="status-line">
                ◇ Offline core selected — time, maths, timers, notes, dice, banter. Connect OpenJarvis for
                mail, calendar, search and research.
              </div>
            )}
            {isServer && (
              <div className="status-line ok">
                ● Using this server's brain
                {config?.serverBrain.provider ? ` — ${config.serverBrain.provider}` : ''}
                {config?.serverBrain.model && config.serverBrain.model !== 'auto' ? ` · ${config.serverBrain.model}` : ''}
              </div>
            )}
          </section>

          {/* ------------------------------------------------------- voice */}
          <section className="section">
            <div className="section-title">Voice</div>
            <div className="status-line" aria-live="polite">
              <span className={speechReady ? 'ok' : 'bad'}>
                {speechReady ? '● Speech engine present' : '● No speech engine in this browser'}
              </span>
              {' · '}
              <span className={micLive ? 'ok' : ''}>{micLive ? 'microphone open' : 'microphone closed'}</span>
              {' · '}
              <span className={micPermission === 'denied' ? 'bad' : ''}>
                permission {micPermission || 'unknown'}
              </span>
              {lastVoiceError ? <span className="bad"> · last error: {lastVoiceError}</span> : null}
            </div>
            <div className="status-line">
              Wake needs one touch after a reload — the browser refuses to open the mic before that. After the
              first tap, saying “{config?.wakeWord || 'honey'}” is enough.
            </div>
            <div className="row">
              <div className="row-label">
                Wake word
                <small>
                  {speechReady
                    ? `Say “${config?.wakeWord || 'honey'}” to summon Honey — Chrome and Android`
                    : 'Not supported in this browser. Use tap-to-talk or typing.'}
                </small>
              </div>
              <button
                className="switch"
                aria-pressed={settings.wakeEnabled}
                aria-label="Enable wake word"
                onClick={() => update({ wakeEnabled: !settings.wakeEnabled })}
              />
            </div>
            <div className="row">
              <div className="row-label">
                Spoken replies
                <small>Honey answers out loud</small>
              </div>
              <button
                className="switch"
                aria-pressed={settings.ttsEnabled}
                aria-label="Enable spoken replies"
                onClick={() => update({ ttsEnabled: !settings.ttsEnabled })}
              />
            </div>
            <div className="row">
              <div className="row-label">
                Conversation mode
                <small>
                  Speak, get an answer out loud, and the mic reopens by itself — no wake word, no taps
                </small>
              </div>
              <button
                className="switch"
                aria-pressed={settings.conversation}
                aria-label="Enable conversation mode"
                onClick={() => update({ conversation: !settings.conversation })}
              />
            </div>
            <div className="field">
              <label htmlFor="voice">Voice</label>
              <select id="voice" value={settings.voiceURI} onChange={(event) => update({ voiceURI: event.target.value })}>
                <option value="">Auto — best British voice available</option>
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} ({voice.lang})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rate">Speed — {settings.rate.toFixed(2)}×</label>
              <input
                id="rate"
                type="range"
                min={0.7}
                max={1.5}
                step={0.05}
                value={settings.rate}
                onChange={(event) => update({ rate: Number(event.target.value) })}
              />
            </div>
            <div className="btn-row">
              <button className="btn" type="button" onClick={onTestVoice}>
                <SpeakerIcon size={16} /> Test voice
              </button>
            </div>
          </section>

          {/* ----------------------------------------------------- persona */}
          <section className="section">
            <div className="section-title">Persona</div>
            <div className="field">
              <label htmlFor="address">Call me</label>
              <input
                id="address"
                type="text"
                placeholder="sir"
                maxLength={24}
                value={settings.address}
                onChange={(event) => update({ address: event.target.value })}
              />
              <span className="hint">Honey uses this when it speaks to you. “sir”, “boss”, your name.</span>
            </div>
          </section>

          {/* --------------------------------------------------- access */}
          <section className="section">
            <div className="section-title">Access</div>
            <div className="field">
              <label htmlFor="token">Honey access token</label>
              <input
                id="token"
                type="password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={config?.requiresToken ? 'required by this server' : 'only if your server sets one'}
                value={settings.accessToken}
                onChange={(event) => update({ accessToken: event.target.value.trim() })}
              />
              <span className="hint">
                Set <code>HONEY_ACCESS_TOKEN</code> on the server to lock it down, then paste the same value
                here.
              </span>
            </div>
          </section>

          {/* ----------------------------------------------------- data */}
          <section className="section">
            <div className="section-title">Data &amp; app</div>
            {nativeShell && (
              <div className="status-line ok">◈ Native shell · {shellPlatform} — voice runs on the phone's engines</div>
            )}
            {canInstall && (
              <div className="btn-row">
                <button className="btn accent" type="button" onClick={onInstall}>
                  <DownloadIcon size={16} /> Install Honey
                </button>
              </div>
            )}
            <div className="btn-row">
              {nativeShell && (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    (window as any).ReactNativeWebView?.postMessage(
                      JSON.stringify({ channel: 'honey', type: 'shell:changeServer' }),
                    );
                  }}
                >
                  Change server address
                </button>
              )}
              <button
                className="btn danger"
                type="button"
                onClick={() => {
                  if (!confirmClear) {
                    setConfirmClear(true);
                    window.setTimeout(() => setConfirmClear(false), 4000);
                    return;
                  }
                  onClearConversation();
                  setConfirmClear(false);
                }}
              >
                {confirmClear ? 'Tap again to confirm' : 'Clear conversation'}
              </button>
              <button className="btn" type="button" onClick={onForgetNotes}>
                Forget notes
              </button>
            </div>
            <div className="status-line">
              {config?.sync ? '☁ History syncing through Supabase' : '◈ History stays on this device'}
              {config?.openjarvis.configured ? ' · OpenJarvis linked server-side' : ''}
            </div>
            <div className="status-line">
              Honey v{config?.version || '0.1.0'} · core {config?.serverBrain.available ? config.serverBrain.provider : 'offline'} ·
              {' '}wake word “{config?.wakeWord || 'honey'}”
            </div>
          </section>
        </div>
      </div>
    </>,
    document.body,
  );
}
