import { useLayoutEffect, useRef, useState } from 'octane';

// A text field focused as it opens shows the value it was given (tests/e2e/scenarios/field-focus-value),
// as in Chromium: a panel opens with a controlled field and focuses it, as a dialog with an
// autofocused input does (shadcn/ui's Dialog and Sheet).
export function App() @{
  const [name, setName] = useState('Pedro Duarte');
  const [open, setOpen] = useState(false);
  const field = useRef(null);
  useLayoutEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  <>
    <style>
      body { margin: 0 }
      .page { display: flex; flex-direction: column; gap: 16px; padding: 80px 16px 16px; font-family: var(--font-sans, system-ui); }
      .panel { position: fixed; left: 16px; right: 16px; top: 200px; display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid #ccc; border-radius: 8px; background: #fff; }
      .field { height: 36px; padding: 0 8px; border: 1px solid #888; border-radius: 6px; font-size: 16px; }
    </style>
    <main class="page">
      <button onClick={() => setOpen(true)}>Edit name</button>
      <p>{'Name: ' + name}</p>
    </main>
    @if (open) {
      <div class="panel" role="dialog" aria-label="Edit name">
        <input class="field" id="name-field" aria-label="Name" value={name} ref={field} onInput={(e) => setName(e.target.value)} />
        <button onClick={() => setOpen(false)}>Done</button>
      </div>
    }
  </>
}
