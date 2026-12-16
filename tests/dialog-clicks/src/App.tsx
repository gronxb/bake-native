import { useState } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import './styles.css';

// A Radix alert dialog as shadcn/ui draws it: a fixed overlay over the page, and the card
// centered by `transform: translate(-50%, -50%)`, so its buttons are drawn away from their
// layout boxes. Each handler adds its name to the log; the overlay covers the page button
// "Behind", which a click on it must not reach while the dialog is open (Chromium: the overlay
// is the target). tests/e2e/scenarios/dialog-clicks drives it on every host.
export default function App() {
  const [log, setLog] = useState<string[]>([]);
  const [behind, setBehind] = useState(0);
  const note = (name: string) => setLog((l) => [...l, name]);
  return (
    <main className="page">
      <button className="button" onClick={() => setBehind((n) => n + 1)}>
        Behind
      </button>
      <AlertDialog.Root onOpenChange={(open) => note(open ? 'opened' : 'closed')}>
        <AlertDialog.Trigger className="button">Delete file</AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay" />
          <AlertDialog.Content className="content">
            <AlertDialog.Title className="title">Delete the file?</AlertDialog.Title>
            <AlertDialog.Description className="description">
              This removes it from every device.
            </AlertDialog.Description>
            <button className="button" onClick={() => note('plain')}>
              Plain button
            </button>
            <div className="footer">
              <AlertDialog.Cancel className="button" onClick={() => note('cancel')}>
                Cancel
              </AlertDialog.Cancel>
              <AlertDialog.Action className="button" onClick={() => note('action')}>
                Continue
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      <p className="status" role="status">
        {'Log: ' + (log.length ? log.join(', ') : 'empty')}
      </p>
      <p className="status" role="status">
        {'Behind pressed ' + behind}
      </p>
    </main>
  );
}
