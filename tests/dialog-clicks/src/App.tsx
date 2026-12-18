import { useState } from 'react';
import './styles.css';

// A transform-centered alert dialog as shadcn/ui draws it: a fixed overlay over the page, and
// the card centered by `transform: translate(-50%, -50%)`, so its buttons are drawn away from
// their layout boxes. Each handler adds its name to the log; the overlay covers the page button
// "Behind", which a click on it must not reach while the dialog is open (Chromium: the overlay
// is the target). tests/e2e/scenarios/dialog-clicks drives it on every host.
export default function App() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [behind, setBehind] = useState(0);
  const note = (name: string) => setLog((l) => [...l, name]);
  const openDialog = () => {
    setOpen(true);
    note('opened');
  };
  const closeDialog = (reason: 'cancel' | 'action') => {
    setLog((l) => [...l, reason, 'closed']);
    setOpen(false);
  };
  return (
    <main className="page">
      <button type="button" className="button" onClick={() => setBehind((n) => n + 1)}>
        Behind
      </button>
      <button type="button" className="button" onClick={openDialog}>
        Delete file
      </button>
      {open && (
        <>
          <div className="overlay" aria-hidden="true" onPointerDown={(e) => e.stopPropagation()} />
          <div
            className="content"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            aria-describedby="dialog-description"
          >
            <h2 id="dialog-title" className="title">
              Delete the file?
            </h2>
            <p id="dialog-description" className="description">
              This removes it from every device.
            </p>
            <button type="button" className="button" onClick={() => note('plain')}>
              Plain button
            </button>
            <div className="footer">
              <button type="button" className="button" onClick={() => closeDialog('cancel')}>
                Cancel
              </button>
              <button type="button" className="button" onClick={() => closeDialog('action')}>
                Continue
              </button>
            </div>
          </div>
        </>
      )}
      <p className="status" role="status">
        {'Log: ' + (log.length ? log.join(', ') : 'empty')}
      </p>
      <p className="status" role="status">
        {'Behind pressed ' + behind}
      </p>
    </main>
  );
}
