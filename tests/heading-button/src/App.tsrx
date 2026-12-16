import { useState } from 'octane';

// A button inside a heading (tests/e2e/scenarios/heading-button) is a button that assistive technology finds
// and presses, as in Chromium: an accordion's trigger is a button in an <h3> (Radix' Accordion,
// shadcn/ui's Accordion).
export function App() @{
  const [open, setOpen] = useState(false);

  <>
    <style>
      body { margin: 0 }
      .page { display: flex; flex-direction: column; gap: 16px; padding: 80px 16px 16px; font-family: var(--font-sans, system-ui); }
      h3 { margin: 0; display: flex }
      .trigger { flex: 1; padding: 16px 0; border: 0; background: none; text-align: left; font-size: 16px; font-weight: 500 }
    </style>
    <main class="page">
      <h2>Shipping</h2>
      <h3>
        <button class="trigger" aria-expanded={open} onClick={() => setOpen(!open)}>What is your return policy?</button>
      </h3>
      @if (open) {
        <p>Returns are free within 30 days.</p>
      }
    </main>
  </>
}
