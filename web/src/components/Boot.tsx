import { useEffect, useRef, useState } from 'react';
import { ReactorSvg } from './Reactor';

interface BootProps {
  onDone: () => void;
  linked: boolean;
  brainLabel: string;
  wakeWord: string;
}

export function Boot({ onDone, linked, brainLabel, wakeWord }: BootProps) {
  const [step, setStep] = useState(0);
  const [closing, setClosing] = useState(false);
  const finished = useRef(false);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    setClosing(true);
    window.setTimeout(onDone, 560);
  };

  useEffect(() => {
    const timers = [
      window.setTimeout(() => setStep(1), 220),
      window.setTimeout(() => setStep(2), 480),
      window.setTimeout(() => setStep(3), 730),
      window.setTimeout(() => setStep(4), 960),
      window.setTimeout(finish, 1650),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lines = [
    { label: 'Arc reactor', value: 'online' },
    { label: 'Voice interface', value: 'calibrated' },
    { label: 'OpenJarvis link', value: linked ? brainLabel.toLowerCase() : 'standby' },
    { label: 'Wake word', value: `“${wakeWord}”` },
  ];

  return (
    <div className={`boot ${closing ? 'closing' : ''}`} onClick={finish} role="presentation">
      <div className="boot-inner">
        <div className="boot-reactor">
          <ReactorSvg />
        </div>
        <div className="boot-title">Honey</div>
        <div className="boot-progress" aria-hidden>
          <i />
        </div>
        <div className="boot-lines">
          {lines.map((line, index) => (
            <div key={line.label} style={{ opacity: step > index ? 1 : 0 }}>
              <span>{line.label}</span>
              <b>{step > index ? line.value : '· · ·'}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="boot-skip">Tap to skip</div>
    </div>
  );
}
