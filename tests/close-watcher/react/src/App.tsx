import { useEffect, useRef, useState } from 'react';

// An in-app panel (a sub-screen, a sheet the page draws) that the platform's back closes, through
// the HTML CloseWatcher: while the panel is open a watcher is on the root's close-request stack,
// so Android's back, Escape and Windows' Browser Back reach it instead of leaving the screen. With
// "Keep the panel" on, its `cancel` is canceled: back keeps the panel (an app asking before it
// drops unsaved work). Closed, no watcher is left and back is the host's again (Android: the
// Activity finishes). tests/e2e/platform/close-watcher drives the app on each host.
export default function App() {
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(false);
  const [closes, setCloses] = useState(0);
  const [kept, setKept] = useState(0);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    if (!open) return;
    const watcher = new CloseWatcher();
    watcher.oncancel = (e) => {
      if (!keepRef.current) return;
      e.preventDefault();
      setKept((n) => n + 1);
    };
    watcher.onclose = () => {
      setOpen(false);
      setCloses((n) => n + 1);
    };
    return () => watcher.destroy();
  }, [open]);
  return (
    <div className="page">
      <h1 className="title">Close watcher</h1>
      <p className="note">Open the panel, then press back: the panel closes and the screen stays.</p>
      <button className="action" onClick={() => setOpen(true)}>
        Open panel
      </button>
      <button className="action secondary" aria-pressed={keep} onClick={() => setKeep((k) => !k)}>
        {keep ? 'Keep the panel: on' : 'Keep the panel: off'}
      </button>
      <p className="state">{open ? 'Panel open' : 'Panel closed'}</p>
      <p className="count">{`Closed by back: ${closes}`}</p>
      <p className="count">{`Kept on back: ${kept}`}</p>
      {open && (
        <div className="panel" role="region" aria-label="Panel">
          <p className="panel-title">Panel</p>
          <button className="action" onClick={() => setOpen(false)}>
            Close panel
          </button>
        </div>
      )}
    </div>
  );
}
