import { useRef, useState, type CSSProperties } from 'react';
import './forwarded.css';

function MeasureButton({ style, report }: { style: CSSProperties; report: (size: string) => void }) {
  const label = useRef<HTMLSpanElement>(null);
  return (
    <button
      type="button"
      className="measure-button"
      style={style}
      onClick={(event) => {
        const { width, height } = event.currentTarget.getBoundingClientRect();
        const inner = label.current!.getBoundingClientRect().width;
        report([width, height, inner].map(Math.round).join('/'));
      }}
    >
      <span ref={label} className="measure-label">
        Measure style
      </span>
    </button>
  );
}

export function ForwardedStyleProbe() {
  const [size, report] = useState('pending');
  const style: CSSProperties = {
    flex: 1,
    border: 0,
    padding: '10px 16px',
    appearance: 'none',
    touchAction: 'none',
    transition: 'opacity 150ms ease',
    height: size === 'pending' ? 'var(--probe-height, 44px)' : 'calc(44px + 8px)',
  };
  return (
    <div>
      <div className="measure-row">
        <MeasureButton style={style} report={report} />
      </div>
      <p className="count">{`Forwarded ${size}`}</p>
    </div>
  );
}
