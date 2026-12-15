import { useState } from 'octane';

// A press on a <label>'s text activates its control (tests/e2e/scenarios/label-activation), as in
// Chromium: a switch written as a button (Radix' Switch) inside its label, a checkbox the label
// names with `for`, and radios inside their labels. Each status line shows the control's state.
export function App() @{
  const [airplane, setAirplane] = useState(false);
  const [terms, setTerms] = useState(false);
  const [density, setDensity] = useState('comfortable');

  <>
    <style>
      body { margin: 0 }
      .page { display: flex; flex-direction: column; gap: 20px; padding: 80px 16px 16px; font-family: var(--font-sans, system-ui); }
      .row { display: flex; align-items: center; gap: 10px; padding: 8px 0; }
      .switch { width: 44px; height: 24px; border: 1px solid #888; border-radius: 12px; background: #ddd; padding: 0; }
      .switch[aria-checked='true'] { background: #222; }
    </style>
    <main class="page">
      <label class="row">
        <button class="switch" role="switch" aria-checked={airplane ? 'true' : 'false'} onClick={() => setAirplane(!airplane)} />
        <span>Airplane Mode</span>
      </label>
      <p>{airplane ? 'Airplane mode on' : 'Airplane mode off'}</p>
      <div class="row">
        <input type="checkbox" id="terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
        <label for="terms">Accept terms</label>
      </div>
      <p>{terms ? 'Terms accepted' : 'Terms not accepted'}</p>
      <div role="radiogroup" aria-label="Density">
        <label class="row">
          <input type="radio" name="density" value="comfortable" checked={density === 'comfortable'} onChange={() => setDensity('comfortable')} />
          <span>Comfortable</span>
        </label>
        <label class="row">
          <input type="radio" name="density" value="compact" checked={density === 'compact'} onChange={() => setDensity('compact')} />
          <span>Compact</span>
        </label>
      </div>
      <p>{'Density: ' + density}</p>
    </main>
  </>
}
