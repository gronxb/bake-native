// Text fields and the soft keyboard (tests/e2e/scenarios/keyboard-focus/keyboard-focus.e2e.ts, every platform): the
// keyboard is up while a text field has focus and down otherwise, whichever way the field loses
// it: a tap on the button (which still acts), a tap on an area that takes no focus, the field
// unmounted by a screen change (Enter in the first field), the field hidden (Enter in the second
// field), or focus moved to the other field (the keyboard stays). The status line shows what the
// button and the fields did.
import { useState } from 'octane';

export function App() @{
  const [screen, setScreen] = useState('fields');
  const [deploys, setDeploys] = useState(0);
  const [second, setSecond] = useState('');
  const [secondHidden, setSecondHidden] = useState(false);
  @if (screen === 'fields') {
    <main class="page">
      <p class="status" data-testid="status">{'Deploys ' + deploys + ' / second ' + (secondHidden ? 'hidden' : second || 'empty')}</p>
      <input class="field" data-testid="first" placeholder="Search services"
        onKeyDown={(e) => { if (e.key === 'Enter') setScreen('next'); }} />
      <input class="field" data-testid="second" placeholder="Second field" value={second} hidden={secondHidden}
        onInput={(e) => setSecond(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') setSecondHidden(true); }} />
      <button class="tab" data-testid="deploys" onClick={() => setDeploys(deploys + 1)}>Deploys</button>
      <div class="blank" data-testid="blank">Nothing to focus here</div>
    </main>
  } @else {
    <main class="page">
      <p class="status" data-testid="next">Next screen</p>
      <button class="tab" onClick={() => setScreen('fields')}>Back</button>
    </main>
  }
}
