import { Fragment, useEffect, useRef } from 'react';
import type { Message } from '../lib/types';
import { HexGlyph } from './Icons';

interface TranscriptProps {
  messages: Message[];
  busy: boolean;
  interim: string;
  onQuick: (text: string) => void;
  onOpenSettings: () => void;
  wakeWord: string;
  voiceSupported: boolean;
}

const QUICK_ACTIONS = [
  { label: 'Morning briefing', text: 'Morning briefing' },
  { label: 'Status report', text: 'Give me a status report' },
  { label: 'What time is it?', text: 'What time is it?' },
  { label: 'Set a 5 minute timer', text: 'Set a timer for 5 minutes' },
  { label: 'Save a note', text: 'Note that I need to recalibrate the reactor' },
  { label: 'House Party Protocol', text: 'Run the house party protocol' },
  { label: 'What can you do?', text: 'What can you do?' },
];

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

export function Transcript({ messages, busy, interim, onQuick, onOpenSettings, wakeWord, voiceSupported }: TranscriptProps) {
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
          <h2>Honey is online</h2>
          <p>
            {voiceSupported
              ? `Tap the reactor and talk, or enable the mic and just say “${wakeWord}”.`
              : 'This browser has no voice engine — type below. Chrome and Android support voice best.'}
          </p>
          <div className="quick">
            {QUICK_ACTIONS.map((action) => (
              <button key={action.label} type="button" onClick={() => onQuick(action.text)}>
                {action.label}
              </button>
            ))}
            <button type="button" onClick={onOpenSettings}>
              Connect a brain
            </button>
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
