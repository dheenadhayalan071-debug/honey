import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AGENTS, PRESETS, SKILL_COMMANDS, SKILL_SOURCES, agentSpec } from '../lib/agents';
import {
  type JarvisAgents,
  type JarvisAuth,
  type JarvisInfo,
  type JarvisRecommended,
  type JarvisSavings,
  fetchJarvisAgents,
  fetchJarvisChannels,
  fetchJarvisInfo,
  fetchJarvisRecommended,
  fetchJarvisSavings,
  fetchJarvisSkills,
  isJarvisLinked,
} from '../lib/openjarvis';
import type { ServerConfig, Settings } from '../lib/types';
import { BackIcon, CloseIcon, SearchIcon } from './Icons';

interface DeckProps {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  config: ServerConfig | null;
  onResearch: (query: string) => void;
  onBriefing: () => void;
  onOpenSettings: () => void;
}

type Tab = 'system' | 'agents' | 'skills';

type Load<T> = { state: 'idle' | 'loading' | 'ok' | 'error'; data?: T; error?: string };

const TABS: { id: Tab; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'agents', label: 'Agents' },
  { id: 'skills', label: 'Skills' },
];

export function Deck({ open, onClose, settings, config, onResearch, onBriefing, onOpenSettings }: DeckProps) {
  const [tab, setTab] = useState<Tab>('system');
  const [info, setInfo] = useState<Load<JarvisInfo>>({ state: 'idle' });
  const [agents, setAgents] = useState<Load<JarvisAgents>>({ state: 'idle' });
  const [skills, setSkills] = useState<Load<string[]>>({ state: 'idle' });
  const [channels, setChannels] = useState<Load<string[]>>({ state: 'idle' });
  const [savings, setSavings] = useState<Load<JarvisSavings>>({ state: 'idle' });
  const [recommended, setRecommended] = useState<Load<JarvisRecommended>>({ state: 'idle' });
  const [query, setQuery] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const linked = isJarvisLinked(settings.brain, config);

  const providerLabel = (id?: string) =>
    config?.providers.find((provider) => provider.id === id)?.label || id || 'server default';
  const deviceBrain =
    settings.brain.provider === 'demo'
      ? 'offline core — no key needed'
      : !settings.brain.provider
        ? config?.serverBrain.available
          ? `server default · ${providerLabel(config.serverBrain.provider)}`
          : 'server default — no key on the server yet'
        : `${providerLabel(settings.brain.provider)} · ${settings.brain.model || 'auto model'}${
            settings.brain.apiKey ? '' : ' · no key on this device'
          }`;
  const deploymentBrain = config?.serverBrain.available
    ? `${providerLabel(config.serverBrain.provider)} · ${config.serverBrain.model || 'auto model'}${
        config.serverBrain.keySource ? ` · ${config.serverBrain.keySource}` : ''
      }`
    : 'no provider key in the deployment env';

  const refresh = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const auth: JarvisAuth = { brain: settings.brain, accessToken: settings.accessToken };
    const signal = controller.signal;

    const settle = <T,>(set: (value: Load<T>) => void, work: Promise<T>) => {
      set({ state: 'loading' });
      work
        .then((data) => !signal.aborted && set({ state: 'ok', data }))
        .catch((error: any) => !signal.aborted && set({ state: 'error', error: error?.message || 'unreachable' }));
    };

    settle(setInfo, fetchJarvisInfo(auth, signal));
    settle(setAgents, fetchJarvisAgents(auth, signal));
    settle(setSkills, fetchJarvisSkills(auth, signal));
    settle(setChannels, fetchJarvisChannels(auth, signal).then(toChannelNames));
    settle(setSavings, fetchJarvisSavings(auth, signal));
    settle(setRecommended, fetchJarvisRecommended(auth, signal));
  }, [settings.brain, settings.accessToken]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }
    if (linked) void refresh();
  }, [open, linked, refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const startResearch = () => {
    const topic = query.trim();
    if (!topic) return;
    setQuery('');
    onClose();
    onResearch(topic);
  };

  const registered = agents.data?.registered || [];
  const running = agents.data?.running || [];
  const registeredKeys = new Set(registered.map((agent) => agent.key));
  // Real servers register far more than the eight documented agents; show the
  // extras too rather than pretending the catalogue is the whole world.
  const extraRegistered = registered.filter((agent) => !agentSpec(agent.key));

  // `/v1/skills` lists an in-process registry on 1.0.x, so a CLI install shows up
  // empty. HONEY_SKILLS lets the operator declare the real set; the API wins when
  // it does return something.
  const apiSkills = skills.data || [];
  const declaredSkills = config?.skills?.declared || [];
  const visibleSkills = apiSkills.length ? apiSkills : declaredSkills;
  const skillsFromDeclaration = !apiSkills.length && declaredSkills.length > 0;

  return createPortal(
    <>
      <div className="scrim" onClick={onClose} role="presentation" />
      <div className="sheet deck" role="dialog" aria-modal="true" aria-label="OpenJarvis command deck">
        <div className="sheet-grip">
          <i />
        </div>
        <div className="sheet-head">
          <button type="button" className="sheet-back" onClick={onClose} aria-label="Back to Honey">
            <BackIcon />
            <span>Home</span>
          </button>
          <h2>Command deck</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close command deck">
            <CloseIcon />
          </button>
        </div>

        <div className="deck-tabs" role="tablist" aria-label="Deck sections">
          {TABS.map((entry) => {
            const count =
              entry.id === 'agents'
                ? registered.length || AGENTS.length
                : entry.id === 'skills'
                  ? visibleSkills.length
                  : 0;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                className={`deck-tab ${tab === entry.id ? 'active' : ''}`}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
                {count > 0 && <span className="tab-count">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="sheet-body">
          {!linked && (
            <div className="deck-note">
              <strong>OpenJarvis is not linked.</strong> Chat still works on your brain
              {config?.serverBrain.available ? ` (${config.serverBrain.provider})` : ''}. Research, agents and the
              briefing agent are the parts that need an OpenJarvis host.
              <button type="button" className="link" onClick={onOpenSettings}>
                Brain settings
              </button>
            </div>
          )}

          {/* -------------------------------------------------------- system */}
          {tab === 'system' && (
            <>
              <section className="section">
                <div className="section-title">Brains</div>
                <div className="deck-rows">
                  <Row label="This device" value={deviceBrain} />
                  <Row label="Deployment" value={deploymentBrain} />
                  <Row label="OpenJarvis" value={linked ? 'linked' : 'not linked'} />
                </div>
                <div className="btn-row">
                  <button type="button" className="btn" onClick={onOpenSettings}>
                    Change brain
                  </button>
                </div>
              </section>

              <section className="section">
                <div className="section-title">Deep research</div>
                <p className="hint" style={{ margin: 0 }}>
                  Runs OpenJarvis's <code>deep_research</code> agent: search, read, synthesise with citations.
                </p>
                <div className="deck-input-row">
                  <input
                    className="deck-input"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') startResearch();
                    }}
                    placeholder="e.g. solid-state battery startups"
                    aria-label="Research topic"
                  />
                  <button type="button" className="btn primary" onClick={startResearch} disabled={!query.trim() || !linked}>
                    <SearchIcon size={16} /> Research
                  </button>
                </div>
                {!linked && <p className="hint" style={{ margin: 0 }}>Research needs an OpenJarvis endpoint.</p>}
                {linked && info.data?.engine === 'cloud' && (
                  <p className="hint" style={{ margin: 0 }}>
                    Heads-up: on OpenJarvis 1.0.x the research agent passes an Ollama-only option
                    (<code>num_ctx</code>) to cloud engines and fails before synthesis. Local engine =
                    research works; cloud engine = plain chat still fine.
                  </p>
                )}
              </section>

              <section className="section">
                <div className="section-title">Routines</div>
                <div className="btn-row">
                  <button type="button" className="btn" onClick={() => { onClose(); onBriefing(); }}>
                    ☀ Morning briefing
                  </button>
                  <button type="button" className="btn" onClick={onOpenSettings}>
                    Brain settings
                  </button>
                </div>
              </section>

              <section className="section">
                <div className="section-title">Server</div>
                {info.state === 'ok' ? (
                  <div className="deck-rows">
                    <Row label="Engine" value={info.data?.engine || 'unknown'} />
                    <Row label="Model" value={info.data?.model || 'default'} />
                    <Row label="Agent" value={info.data?.agent || 'simple (no agent)'} />
                    {recommended.state === 'ok' && recommended.data?.model ? (
                      <Row
                        label="Best model here"
                        value={`${recommended.data.model}${recommended.data.reason ? ` · ${recommended.data.reason}` : ''}`}
                      />
                    ) : null}
                    <Row
                      label="Channels"
                      value={
                        channels.state === 'ok'
                          ? channels.data?.length
                            ? channels.data.join(' · ')
                            : 'none configured'
                          : channels.state === 'error'
                            ? channels.error || 'unavailable'
                            : '…'
                      }
                    />
                    <Row label="Registered agents" value={String(registered.length || AGENTS.length)} />
                  </div>
                ) : (
                  <p className="hint" style={{ margin: 0 }}>
                    {info.state === 'loading'
                      ? 'Reading /v1/info…'
                      : info.state === 'error'
                        ? info.error || 'OpenJarvis unreachable.'
                        : 'Not linked.'}
                  </p>
                )}
              </section>

              <section className="section">
                <div className="section-title">Local-first savings</div>
                {savings.state === 'ok' && savings.data ? (
                  <div className="deck-rows">
                    <Row label="Calls" value={String(savings.data.total_calls ?? 0)} />
                    <Row label="Tokens" value={Number(savings.data.total_tokens ?? 0).toLocaleString()} />
                    <Row label="Local cost" value="$0.00" />
                    <Row label="Cloud equivalent / month" value={money(savings.data.monthly_projection)} />
                  </div>
                ) : (
                  <p className="hint" style={{ margin: 0 }}>
                    {savings.state === 'error'
                      ? savings.error || 'Savings telemetry unavailable.'
                      : savings.state === 'loading'
                        ? 'Reading /v1/savings…'
                        : 'Nothing measured yet.'}
                  </p>
                )}
              </section>

              <section className="section">
                <div className="section-title">Presets</div>
                <p className="hint" style={{ margin: 0 }}>
                  On the host: <code>jarvis init --preset &lt;id&gt;</code>
                </p>
                <div className="deck-chips">
                  {PRESETS.map((preset) => (
                    <span key={preset.id} className="chip static" title={preset.label}>
                      {preset.id}
                    </span>
                  ))}
                </div>
              </section>
            </>
          )}

          {/* -------------------------------------------------------- agents */}
          {tab === 'agents' && (
            <>
              <section className="section">
                <div className="section-title">Built-in agents · {AGENTS.length}</div>
                <div className="agent-list">
                  {AGENTS.map((agent) => {
                    const live = registeredKeys.has(agent.key);
                    return (
                      <div key={agent.key} className={`agent ${live ? 'live' : ''}`}>
                        <div className="agent-top">
                          <span className="agent-key">{agent.key}</span>
                          <span className={`mode-badge ${agent.mode.toLowerCase()}`}>{agent.mode}</span>
                          {live && <span className="agent-live">registered</span>}
                        </div>
                        <p className="agent-summary">{agent.summary}</p>
                        <p className="agent-via">{agent.via}</p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {extraRegistered.length > 0 && (
                <section className="section">
                  <div className="section-title">Also registered · {extraRegistered.length}</div>
                  <div className="deck-chips">
                    {extraRegistered.map((agent) => (
                      <span key={agent.key} className="chip static" title={agent.class || agent.key}>
                        {agent.key}
                      </span>
                    ))}
                  </div>
                  <p className="hint" style={{ margin: 0 }}>
                    On your server but outside the README's eight. Honey lists them so nothing is hidden.
                  </p>
                </section>
              )}

              <section className="section">
                <div className="section-title">Running now</div>
                {running.length ? (
                  <div className="deck-chips">
                    {running.map((agent) => (
                      <span key={agent.id} className="chip static">
                        {agent.type || agentSpec(String(agent.type || ''))?.key || 'agent'} · {agent.status || 'running'}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="hint" style={{ margin: 0 }}>
                    {agents.state === 'error'
                      ? agents.error || 'Agent registry unreachable.'
                      : linked
                        ? 'No managed agents running. Start them on the host with the OpenJarvis CLI.'
                        : 'Link a brain to see live agents.'}
                  </p>
                )}
              </section>
            </>
          )}

          {/* -------------------------------------------------------- skills */}
          {tab === 'skills' && (
            <>
              <section className="section">
                <div className="section-title">
                  Installed on your server
                  {skillsFromDeclaration ? ' · declared' : ''}
                </div>
                {visibleSkills.length ? (
                  <>
                    <div className="deck-chips">
                      {visibleSkills.map((name) => (
                        <span key={name} className="chip static">
                          {name}
                        </span>
                      ))}
                    </div>
                    <p className="hint" style={{ margin: 0 }}>
                      {skillsFromDeclaration
                        ? 'Declared with HONEY_SKILLS. OpenJarvis 1.0.x lists an in-process registry on /v1/skills, which stays empty for CLI installs.'
                        : `Reported by /v1/skills. Check the same list on the host with ${'`'}jarvis skill list${'`'}.`}
                    </p>
                  </>
                ) : (
                  <p className="hint" style={{ margin: 0 }}>
                    {skills.state === 'error'
                      ? skills.error || 'Skill registry unreachable.'
                      : skills.state === 'loading'
                        ? 'Reading /v1/skills…'
                        : 'The API reports none — on 1.0.x it lists an in-process registry, so CLI installs do not appear here. Install with the command below, confirm with `jarvis skill list`, and set HONEY_SKILLS to show them.'}
                  </p>
                )}
              </section>

              <section className="section">
                <div className="section-title">Skill workflow</div>
                <div className="cmd-list">
                  {SKILL_COMMANDS.map((entry) => (
                    <div key={entry.cmd} className="cmd">
                      <code>{entry.cmd}</code>
                      <span>{entry.what}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="section">
                <div className="section-title">Sources</div>
                <div className="deck-rows">
                  {SKILL_SOURCES.map((source) => (
                    <Row key={source.name} label={source.name} value={source.note} />
                  ))}
                </div>
                <p className="hint" style={{ margin: 0 }}>
                  Skills are managed on the host (<code>~/.openjarvis/skills/</code>); the HUD mirrors what is installed.
                </p>
              </section>
            </>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="deck-row">
      <span className="deck-row-label">{label}</span>
      <span className="deck-row-value">{value}</span>
    </div>
  );
}

function toChannelNames(data: { channels?: (string | { name?: string; id?: string })[] }): string[] {
  return (data.channels || [])
    .map((channel) => (typeof channel === 'string' ? channel : channel.name || channel.id || ''))
    .filter(Boolean);
}

function money(projection?: Record<string, number>): string {
  if (!projection) return 'n/a';
  const total = Object.values(projection).reduce((sum, value) => sum + (Number(value) || 0), 0);
  if (!total) return 'n/a';
  return `$${total.toFixed(2)}`;
}
