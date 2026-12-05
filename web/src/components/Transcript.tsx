import { Fragment, useEffect, useRef } from 'react';
import type { Message } from '../lib/types';
import { GearIcon, GridIcon, HexGlyph, SearchIcon, SunriseIcon } from './Icons';

interface TranscriptProps {
  messages: Message[];
  busy: boolean;
  interim: string;
  onQuick: (text: string) => void;
  onOpenSettings: () => void;
  onOpenDeck: () => void;
  wakeWord: string;
  voiceSupported: boolean;
  address: string;
}

const SECONDARY_ACTIONS = [
  { label: 'What can you do?', text: 'What can you do?' },
  { label: 'Set a 5 minute timer', text: 'Set a timer for 5 minutes' },
  { label: 'Order the House Party Protocol', text: 'Run the house party protocol' },
  { label: 'Save a note', text: 'Note that I need to recalibrate the reactor' },
];

function greeting(now = new Date()) {
  const hour = now.getHours();
  if (hour < 5) return 'Still awake';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

const LINK_RE = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+|\[[^\]]+\]\([^)]+\))/g;

function rich(text: string) {
  return text.split('\n').map((line, lineIndex) => (
    <Fragment key={lineIndex}>
      {lineIndex > 0 && <br />}
      {line.split(LINK_RE).filter(Boolean).map((part, index) => {
        if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
        if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
        const md = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (md) {
          return (
            <a key={index} className="link" href={md[2]} target="_blank" rel="noreferrer noopener">
              {md[1]}
            </a>
          );
        }
        if (/^https?:\/\//.test(part)) {
          return (
            <a key={index} className="link" href={part} target="_blank" rel="noreferrer noopener">
              {part.replace(/^https?:\/\//, '').slice(0, 42)}
            </a>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </Fragment>
  ));
}

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export function Transcript({
  messages,
  busy,
  interim,
  onQuick,
  onOpenSettings,
  onOpenDeck,
  wakeWord,
  voiceSupported,
  address,
}: TranscriptProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastText = messages.length ? messages[messages.length - 1].text : '';

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 220;
    if (nearBottom) endRef.current?.scrollIntoView({ behavior: busy ? 'auto' : 'smooth', block: 'end' });
  }, [messages.length, lastText, busy, interim]);

  const empty = messages.length === 0;

  return (
    <div className="log" ref={scrollerRef} role="log" aria-live="polite" aria-relevant="additions text">
      {empty ? (
        <div className="empty">
          <div className="hero-mark" aria-hidden>
            <HexGlyph className="glyph" />
          </div>
          <div className="hero-kicker">
            <i className="dot" />
            Honey core online
          </div>
          <h2>
            {greeting()}, {address}.
          </h2>
          <p>
            {voiceSupported
              ? `Tap the reactor and speak, or switch the mic on and say “${wakeWord}”.`
              : 'This browser has no voice engine, so type below. Chrome and Android handle voice best.'}
          </p>
          <div className="tiles">
            <button type="button" className="tile accent" onClick={() => onQuick('Morning briefing')}>
              <span className="tile-icon">
                <SunriseIcon size={19} />
              </span>
              <span className="tile-label">Brief me</span>
              <span className="tile-hint">morning digest</span>
            </button>
            <button type="button" className="tile" onClick={() => onQuick('What can you do?')}>
              <span className="tile-icon">
                <SearchIcon size={19} />
              </span>
              <span className="tile-label">Ask anything</span>
              <span className="tile-hint">answers, research</span>
            </button>
            <button type="button" className="tile" onClick={onOpenDeck}>
              <span className="tile-icon">
                <GridIcon size={19} />
              </span>
              <span className="tile-label">Command deck</span>
              <span className="tile-hint">agents, skills, models</span>
            </button>
            <button type="button" className="tile" onClick={onOpenSettings}>
              <span className="tile-icon">
                <GearIcon size={19} />
              </span>
              <span className="tile-label">Set up brain</span>
              <span className="tile-hint">host, voice, wake</span>
            </button>
          </div>
          <div className="quick">
            {SECONDARY_ACTIONS.map((action) => (
              <button key={action.label} type="button" onClick={() => onQuick(action.text)}>
                {action.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((message) => {
          if (message.role === 'system') {
            return (
              <div key={message.id} className={`msg system ${message.error ? 'error' : ''}`}>
                <div className="msg-body">{message.text}</div>
              </div>
            );
          }
          if (message.role === 'user') {
            return (
              <div key={message.id} className="msg user">
                <div>
                  <div className="msg-body">{rich(message.text)}</div>
                  <div className="msg-meta" style={{ justifyContent: 'flex-end' }}>
                    <span>{time(message.at)}</span>
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div key={message.id} className="msg assistant">
              <div className="msg-avatar">
                <HexGlyph className="glyph" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="msg-body">
                  {message.text ? rich(message.text) : message.pending ? (
                    <span className="typing" aria-label="Honey is thinking">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null}
                  {message.pending && message.text && <span className="caret" />}
                </div>
                <div className="msg-meta">
                  <span>{message.brain || 'honey core'}</span>
                  {message.model && <span>· {message.model}</span>}
                  <span>· {time(message.at)}</span>
                </div>
              </div>
            </div>
          );
        })
      )}

      {interim && (
        <div className="msg user" style={{ opacity: 0.62 }}>
          <div>
            <div className="msg-body" style={{ borderStyle: 'dashed' }}>
              {interim}
              <span className="caret" />
            </div>
          </div>
        </div>
      )}

      <div ref={endRef} />
    </div>
  );
}
