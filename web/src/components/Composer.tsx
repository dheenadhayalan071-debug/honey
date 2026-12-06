import { useEffect, useRef, useState } from 'react';
import { MicIcon, SendIcon, SpeakerIcon, StopIcon } from './Icons';

interface ComposerProps {
  onSend: (text: string) => void;
  onMic: () => void;
  onStop: () => void;
  listening: boolean;
  speaking: boolean;
  busy: boolean;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  onSendNow: () => void;
  hint: string;
}

export function Composer({
  onSend,
  onMic,
  onStop,
  listening,
  speaking,
  busy,
  ttsEnabled,
  onToggleTts,
  onSendNow,
  hint,
}: ComposerProps) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) inputRef.current?.focus();
  }, []);

  const submit = () => {
    const text = value.trim();
    if (!text) {
      // Nothing typed: while the mic is hot this submits the sentence so far.
      if (listening) onSendNow();
      else onMic();
      return;
    }
    setValue('');
    onSend(text);
  };

  return (
    <div className="dock">
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={listening ? 'Listening…' : 'Ask Honey…'}
          aria-label="Message Honey"
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="send"
          spellCheck={false}
        />
        <button
          type="button"
          className={`orb ${listening ? 'live' : ''}`}
          onClick={onMic}
          aria-label={listening ? 'Stop listening' : 'Talk to Honey'}
          aria-pressed={listening}
        >
          <MicIcon />
        </button>
        {speaking ? (
          <button type="button" className="orb primary" onClick={onStop} aria-label="Stop speaking">
            <StopIcon />
          </button>
        ) : (
          <button
            type="submit"
            className="orb primary"
            aria-label={value.trim() ? 'Send' : listening ? 'Send what you said' : 'Send or listen'}
          >
            <SendIcon />
          </button>
        )}
        <button
          type="button"
          className={`icon-btn ${ttsEnabled ? '' : 'bad'}`}
          onClick={onToggleTts}
          aria-label={ttsEnabled ? 'Mute voice replies' : 'Unmute voice replies'}
        >
          <SpeakerIcon muted={!ttsEnabled} size={18} />
        </button>
      </form>
      <div className="mic-hint">{busy ? 'Computing…' : hint}</div>
    </div>
  );
}
