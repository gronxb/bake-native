import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { ForwardedStyleProbe } from './ForwardedStyleProbe';

// A listener added with `ref.current.addEventListener` in a mount effect, as React DOM code does
// it. React runs the first render's mount effects in the same JS entry as the render, before the
// core's first commit and, on a baked first screen, before the screen is adopted: the runtime
// queues the registration behind the batch that creates the button. The button has no onClick:
// only the ref listener counts its taps. tests/e2e/scenarios/mount-listener drives the app on each host.
const THEMES = ['red', 'blue', 'fallback'] as const;
type Theme = (typeof THEMES)[number];

export default function App() {
  const button = useRef<HTMLButtonElement>(null);
  const [taps, setTaps] = useState(0);
  const [linked, setLinked] = useState(0);
  const [theme, setTheme] = useState<Theme>('red');
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = button.current!;
    const controller = new AbortController();
    const onClick = () => setTaps((n) => n + 1);
    el.addEventListener('click', onClick);
    // The second listener ends on the first click. The independent listener stays live.
    el.addEventListener(
      'click',
      () => {
        setLinked((n) => n + 1);
        controller.abort();
      },
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
      el.removeEventListener('click', onClick);
    };
  }, []);
  const nextTheme = () => setTheme((cur) => THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length]);
  const hostClass = theme === 'fallback' ? 'var-host' : `var-host var-${theme}`;
  const hostStyle = { '--swatch-w': wide ? '160px' : '80px' } as CSSProperties;
  return (
    <div className="page">
      <h1 className="title">Mount listener</h1>
      <p className="note">
        The button below counts taps through a listener its mount effect added with addEventListener.
      </p>
      <button ref={button} className="tap">
        Count a tap
      </button>
      <p className="count">{`Ref listener taps: ${taps}`}</p>
      <p className="count">{`Signal listener taps: ${linked} of ${taps}`}</p>
      <div className={hostClass} style={hostStyle} data-testid="css-var-parent">
        <div className="var-actions">
          <button type="button" className="var-btn" onClick={nextTheme}>
            Switch var theme
          </button>
          <button type="button" className="var-btn" onClick={() => setWide((w) => !w)}>
            Toggle var width
          </button>
        </div>
        <div className="var-middle">
          <div className="var-swatch" data-testid="css-var-swatch" />
        </div>
        <p className="var-status">{`Theme: ${theme}, width: ${wide ? '160px' : '80px'}`}</p>
      </div>
      <ForwardedStyleProbe />
    </div>
  );
}
