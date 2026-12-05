import { useEffect, useRef, useState } from 'react';
import type { DigestMeta } from '../lib/digest';
import { CloseIcon, PauseIcon, PlayIcon, SpeakerIcon } from './Icons';
import { Waveform } from './Reactor';

export interface DigestView {
  status: 'loading' | 'ready' | 'error';
  startedAt: number;
  meta?: DigestMeta;
  audioUrl?: string | null;
  error?: string;
}

interface DigestPlayerProps {
  view: DigestView;
  onClose: () => void;
  onRetry: () => void;
  onSpeakText: () => void;
  onPlayingChange: (playing: boolean) => void;
}

const clock = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

export function DigestPlayer({ view, onClose, onRetry, onSpeakText, onPlayingChange }: DigestPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  /* loading timer */
  useEffect(() => {
    if (view.status !== 'loading') return;
    setElapsed(Math.round((Date.now() - view.startedAt) / 1000));
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - view.startedAt) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [view.status, view.startedAt]);

  /* audio lifecycle */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!view.audioUrl) {
      audio.removeAttribute('src');
      audio.load();
      setPlaying(false);
      onPlayingChange(false);
      return;
    }
    audio.currentTime = 0;
    setCurrent(0);
    play(audio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.audioUrl]);

  useEffect(() => {
    onPlayingChange(playing);
  }, [playing, onPlayingChange]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      onPlayingChange(false);
    },
    [onPlayingChange],
  );

  /** play() is async and can be blocked (or missing in test environments). */
  const play = (audio: HTMLAudioElement) => {
    try {
      const attempt = audio.play();
      if (attempt && typeof attempt.then === 'function') {
        attempt.then(
          () => setAutoplayBlocked(false),
          () => setAutoplayBlocked(true),
        );
      } else {
        setAutoplayBlocked(true);
      }
    } catch {
      setAutoplayBlocked(true);
    }
  };

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio || !view.audioUrl) return;
    if (audio.paused) play(audio);
    else audio.pause();
  };

  const seek = (event: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(audio.currentTime);
  };

  const progress = duration ? (current / duration) * 100 : 0;
  const meta = view.meta;
  const hasAudio = Boolean(view.audioUrl);

  return (
    <div className={`digest ${view.status}`} role="region" aria-label="Morning briefing">
      <audio
        ref={audioRef}
        src={view.audioUrl || undefined}
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
        onError={() => setPlaying(false)}
      />

      <div className="digest-top">
        <span className="digest-badge">Briefing</span>
        <span className="digest-meta">
          {view.status === 'loading'
            ? 'assembling'
            : view.status === 'error'
              ? 'link fault'
              : [meta?.model_used, meta?.voice_used].filter(Boolean).join(' · ') || 'OpenJarvis digest'}
        </span>
        {view.status === 'ready' && (
          <button className="digest-rebuild" onClick={onRetry} title="Regenerate with fresh sources">
            rebuild
          </button>
        )}
        <button className="digest-close" onClick={onClose} aria-label="Close briefing">
          <CloseIcon size={16} />
        </button>
      </div>

      {view.status === 'loading' && (
        <div className="digest-loading">
          <div className="digest-scan" aria-hidden />
          <div className="digest-loading-text">
            Pulling mail, calendar and news…
            <span className="digest-dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
          </div>
          <div className="digest-hint">
            {elapsed}s{elapsed > 8 ? ' — the first run of the day can take a minute' : ''}
          </div>
        </div>
      )}

      {view.status === 'error' && (
        <div className="digest-error-block">
          <div className="digest-error-text">{view.error || 'The digest could not be built.'}</div>
          <div className="digest-actions">
            <button className="digest-btn" onClick={onRetry}>
              Try again
            </button>
            <button className="digest-btn ghost" onClick={onClose}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {view.status === 'ready' && (
        <>
          <div className="digest-controls">
            <button
              className="digest-play"
              onClick={hasAudio ? toggle : onSpeakText}
              aria-label={hasAudio ? (playing ? 'Pause briefing' : 'Play briefing') : 'Speak briefing'}
            >
              {hasAudio && playing ? <PauseIcon /> : hasAudio ? <PlayIcon /> : <SpeakerIcon />}
            </button>

            <div className="digest-track" onClick={hasAudio ? seek : undefined} role={hasAudio ? 'slider' : undefined} aria-label="Briefing position" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} tabIndex={hasAudio ? 0 : -1}>
              <div className="digest-fill" style={{ width: `${hasAudio ? progress : 0}%` }} />
              <div className="digest-knob" style={{ left: `${hasAudio ? progress : 0}%` }} />
            </div>

            <span className="digest-time">{hasAudio ? `${clock(current)} / ${clock(duration)}` : 'text only'}</span>
          </div>

          <div className="digest-bottom">
            <Waveform active={playing} />
            <span className="digest-note">
              {hasAudio
                ? autoplayBlocked
                  ? 'Tap play to hear it'
                  : 'Rendered by OpenJarvis TTS'
                : 'No audio from the brain — tap the speaker to read it aloud here'}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
