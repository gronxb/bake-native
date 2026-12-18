import { useEffect, useRef, useState } from 'octane';

// document.visibilityState, document.hidden and visibilitychange (tests/e2e/page-visibility): the
// app going to the background is a hidden tab, coming back a visible one. The first render reads
// the state too: always "visible", on the web and in a baked first screen.
const first = document.visibilityState;
const log: string[] = [];

export function App() @{
  const [text, setText] = useState('changes: none');
  const [now, setNow] = useState(document.visibilityState);
  const [listening, setListening] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [revealEnded, setRevealEnded] = useState(0);
  const [stepOpacity, setStepOpacity] = useState(0);
  const [stepEnded, setStepEnded] = useState(0);
  const listenerRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const changed = () => {
      log.push(`${document.visibilityState}/${document.hidden}`);
      setNow(document.visibilityState);
      setText(`changes: ${log.join(' ')}`);
    };
    listenerRef.current = changed;
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      if (listenerRef.current === changed) listenerRef.current = null;
    };
  }, []);
  const stopListening = () => {
    if (listenerRef.current) {
      document.removeEventListener('visibilitychange', listenerRef.current);
      listenerRef.current = null;
    }
    setListening(false);
  };

  <>
    <style>
      body { margin: 0; background-color: #ffffff; }
      .page { display: flex; flex-direction: column; gap: 12px; padding: 80px 16px 16px; font-family: var(--font-sans, system-ui); font-size: 15px; background-color: #ffffff; }
      button { padding: 12px; font-size: 16px }
      .opacity-controls { display: flex; flex-direction: row; flex-wrap: wrap; gap: 8px; }
      .opacity-btn { padding: 8px 12px; font-size: 14px; }
      .opacity-stage { display: flex; flex-direction: row; gap: 12px; padding: 8px; background-color: #ffffff; }
      .swatch { width: 96px; height: 64px; background-color: #dc2626; }
      .reveal-swatch { display: none; transition: opacity 300ms linear; }
      .reveal-swatch.shown { display: block; opacity: 0.5; }
      .step-swatch { transition: opacity 250ms linear; }
    </style>
    <main class="page">
      <p>{`first render: ${first}`}</p>
      <p>{`now: ${now}`}</p>
      <p>{text}</p>
      <p>{`listening: ${listening ? 'on' : 'off'}`}</p>
      <button onClick={stopListening}>Stop listening</button>
      <div class="opacity-controls">
        <button class="opacity-btn" onClick={() => setRevealed(!revealed)}>Reveal half-opacity</button>
        <button class="opacity-btn" onClick={() => setStepOpacity(0.5)}>Fade to 0.5</button>
        <button class="opacity-btn" onClick={() => setStepOpacity(0.2)}>Fade to 0.2</button>
      </div>
      <p data-testid="opacity-status">
        {`Opacity: reveal=${revealed ? 'shown' : 'hidden'}/${revealEnded} step=${stepOpacity}/${stepEnded}`}
      </p>
      <div class="opacity-stage" data-testid="opacity-stage">
        <div
          class={revealed ? 'swatch reveal-swatch shown' : 'swatch reveal-swatch'}
          data-testid="reveal-swatch"
          onTransitionEnd={() => setRevealEnded(revealEnded + 1)}
        />
        <div
          class="swatch step-swatch"
          data-testid="step-swatch"
          style={{ opacity: stepOpacity }}
          onTransitionEnd={() => setStepEnded(stepEnded + 1)}
        />
      </div>
    </main>
  </>
}
