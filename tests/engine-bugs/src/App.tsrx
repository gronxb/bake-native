import { Modal } from '@bake-native/octane';
import { useState } from 'octane';

// Interaction checks that parity5 (screens only) cannot make.
// - Hit order: three cards overlap by 40px in a flex row; `order` puts the last card in
//   the DOM first. A tap on an overlap hits the card painted on top (the later one in `order`),
//   as in Chromium: tapping between "One" and "Two" reports "One"; between "Three" and "Two",
//   "Two". The tap result is printed (data-testid="hit").
// - A range slider made inside a Modal as it opens (the promo app's quantity
//   slider). With min 1, max 5 and value 1 its thumb must be at the left end from the sheet's
//   first frame (it was drawn mid-track on iOS); no input event fires by itself.
export function App() @{
  const [hit, setHit] = useState('none');
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState(1);
  const [inputs, setInputs] = useState(0);

  <main class="page">
    <div class="stack">
      <div class="card c1" data-testid="one" onClick={() => setHit('One')}>One (order 2)</div>
      <div class="card c2" data-testid="two" onClick={() => setHit('Two')}>Two</div>
      <div class="card c3" data-testid="three" onClick={() => setHit('Three')}>Three (order -1)</div>
    </div>
    <p data-testid="hit">{'hit ' + hit}</p>
    <button class="open" data-testid="open" onClick={() => setOpen(true)}>Open sheet</button>
    <p data-testid="state">{'qty ' + qty + ', input events ' + inputs}</p>
    <Modal visible={open} accessibilityLabel="Quantity" onRequestClose={() => setOpen(false)}>
      @if (open) {
        <div class="sheet">
          <p class="label">{'Quantity ' + qty}</p>
          <input type="range" min="1" max="5" step="1" value={qty} aria-label="Quantity" data-testid="qty"
            style={{ width: '100%' }}
            onInput={(e) => { setInputs(inputs + 1); setQty(Number(e.target.value)); }} />
          <button class="close" data-testid="close" onClick={() => setOpen(false)}>Close</button>
        </div>
      }
    </Modal>
    <style>
      .page { display: flex; flex-direction: column; gap: 12px; padding: 16px; font-family: system-ui; }
      .stack { display: flex; width: 320px; }
      .card { width: 120px; height: 60px; padding: 6px; margin-right: -40px; box-sizing: border-box;
        border: 1px solid #1d1d1f; background-color: #d7f5dd; }
      .c1 { order: 2; background-color: #fff3b0; }
      .c3 { order: -1; background-color: #fde2e1; }
      .open, .close { padding: 8px 12px; }
      .sheet { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    </style>
  </main>
}
