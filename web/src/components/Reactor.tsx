import type { HudState } from '../lib/types';

interface ReactorProps {
  state: HudState;
  onClick?: () => void;
  label?: string;
  compact?: boolean;
}

const TICKS = Array.from({ length: 48 }, (_, i) => i);

export function ReactorSvg({ size = 200 }: { size?: number }) {
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} aria-hidden>
      <defs>
        <radialGradient id="core" cx="50%" cy="42%" r="60%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="35%" stopColor="#fff3e0" />
          <stop offset="70%" stopColor="#f0a63a" />
          <stop offset="100%" stopColor="#7a4d12" stopOpacity="0.2" />
        </radialGradient>
        <radialGradient id="halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffd08a" stopOpacity="0.55" />
          <stop offset="55%" stopColor="#f0a63a" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#f0a63a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffd08a" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#f0a63a" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#ffd08a" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6f6a61" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#1f1f23" stopOpacity="0.45" />
        </linearGradient>
        <filter id="softGlow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* outer engraved casing */}
      <circle cx="100" cy="100" r="97" fill="none" stroke="url(#steel)" strokeWidth="1.4" />
      <circle cx="100" cy="100" r="92" fill="none" stroke="#ffd08a" strokeOpacity="0.1" strokeWidth="0.8" />

      {/* rotating tick ring */}
      <g className="spin-slow">
        {TICKS.map((i) => {
          const angle = (i / TICKS.length) * Math.PI * 2;
          const long = i % 4 === 0;
          const r1 = 88;
          const r2 = long ? 79 : 84;
          return (
            <line
              key={i}
              className="tick"
              x1={100 + Math.cos(angle) * r1}
              y1={100 + Math.sin(angle) * r1}
              x2={100 + Math.cos(angle) * r2}
              y2={100 + Math.sin(angle) * r2}
              strokeWidth={long ? 1.3 : 0.7}
              strokeLinecap="round"
            />
          );
        })}
      </g>

      {/* segmented outer ring */}
      <g className="spin-fast">
        <circle cx="100" cy="100" r="74" fill="none" stroke="url(#ringGrad)" strokeWidth="3.4" strokeDasharray="44 13 8 13" strokeLinecap="round" />
        <circle cx="100" cy="100" r="81" fill="none" stroke="#ffd08a" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="2 7" />
      </g>

      {/* honeycomb lattice — the "Honey" signature */}
      <g className="spin-rev" opacity="0.55">
        <polygon
          points="100,66 129.4,83 129.4,117 100,134 70.6,117 70.6,83"
          fill="none"
          stroke="#f0a63a"
          strokeOpacity="0.35"
          strokeWidth="0.9"
        />
        <circle cx="100" cy="100" r="60" fill="none" stroke="#f0a63a" strokeOpacity="0.18" strokeWidth="0.8" strokeDasharray="18 22" />
      </g>

      {/* coil housing */}
      <g>
        <circle cx="100" cy="100" r="57" fill="none" stroke="url(#steel)" strokeWidth="7" />
        {Array.from({ length: 10 }, (_, i) => {
          const angle = (i / 10) * Math.PI * 2;
          return (
            <rect
              key={i}
              x={100 + Math.cos(angle) * 57 - 4.5}
              y={100 + Math.sin(angle) * 57 - 2.2}
              width="9"
              height="4.4"
              rx="1.6"
              fill="#241a0c"
              stroke="#ffc978"
              strokeOpacity="0.55"
              strokeWidth="0.8"
              transform={`rotate(${(angle * 180) / Math.PI + 90} ${100 + Math.cos(angle) * 57} ${100 + Math.sin(angle) * 57})`}
            />
          );
        })}
      </g>

      {/* inner chrome ring */}
      <circle cx="100" cy="100" r="45" fill="none" stroke="url(#steel)" strokeWidth="2.2" />
      <circle cx="100" cy="100" r="41" fill="none" stroke="#ffd08a" strokeOpacity="0.28" strokeWidth="0.8" />

      {/* halo + core */}
      <circle className="halo" cx="100" cy="100" r="40" fill="url(#halo)" />
      <g className="core-pulse" filter="url(#softGlow)">
        <circle cx="100" cy="100" r="26" fill="#f0a63a" fillOpacity="0.16" />
        <circle cx="100" cy="100" r="17" fill="url(#core)" />
        <circle cx="100" cy="100" r="7" fill="#ffffff" fillOpacity="0.9" />
      </g>

      {/* triangular iris */}
      <path d="M100 82.5l15.2 26.4H84.8z" fill="none" stroke="#fff8ec" strokeOpacity="0.45" strokeWidth="0.9" />

      {/* engraved legend */}
      <g opacity="0.5">
        <path id="legendArc" d="M 100 100 m -88 0 a 88 88 0 1 1 176 0 a 88 88 0 1 1 -176 0" fill="none" />
        <text fontSize="5.1" letterSpacing="2.6" fill="#ffd08a" fillOpacity="0.75" fontFamily="JetBrains Mono Variable, monospace">
          <textPath href="#legendArc" startOffset="6%">
            HONEY · OPENJARVIS LINK · SYSTEMS NOMINAL ·
          </textPath>
        </text>
      </g>
    </svg>
  );
}

export function Waveform({ active }: { active: boolean }) {
  const bars = 26;
  return (
    <div className={`waveform ${active ? 'active' : ''}`} aria-hidden>
      {Array.from({ length: bars }, (_, i) => {
        const mid = Math.abs(i - bars / 2) / (bars / 2);
        return (
          <span
            key={i}
            style={{
              animationDelay: `${(i % 7) * 0.08}s`,
              animationDuration: `${0.7 + (i % 5) * 0.12}s`,
              opacity: active ? 0.35 + (1 - mid) * 0.65 : 0.35,
            }}
          />
        );
      })}
    </div>
  );
}

export function Reactor({ state, onClick, label, compact }: ReactorProps) {
  return (
    <div className={`reactor-zone ${compact ? 'compact' : ''}`}>
      <div className="reactor" data-state={state} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} aria-label={onClick ? 'Talk to Honey' : undefined}
        onKeyDown={(event) => {
          if (onClick && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            onClick();
          }
        }}
      >
        <ReactorSvg />
        {onClick && <span className="reactor-press" aria-hidden />}
      </div>
      <div className="reactor-label">
        {state === 'listening' ? (
          <span className="live-text">◉ Listening</span>
        ) : state === 'thinking' ? (
          <span style={{ color: 'var(--amber)' }}>◈ Thinking</span>
        ) : state === 'speaking' ? (
          <span className="live-text">◉ Speaking</span>
        ) : state === 'error' ? (
          <span style={{ color: 'var(--danger)' }}>⚠ Link fault</span>
        ) : (
          <span>{label || 'Tap reactor to speak'}</span>
        )}
      </div>
      <Waveform active={state === 'listening' || state === 'speaking'} />
    </div>
  );
}
