// expect: (none)
// A component that reads a signal during render (`.get()`) and renders child components: the
// compiler's warm plan (child prefetch) and its memos must come from the universal core, not from
// the DOM runtime (`octane/internal/client` would bring `document` into a native bundle).
import { signal$ } from 'octane/signals';

const count$ = signal$(0);

function Label(props) @{
  <bake-text class="label">{props.title as string}</bake-text>
}

function Badge(props) @{
  <bake-text class="badge">{props.value as number}</bake-text>
}

export function App() @{
  const count = count$.get();
  <bake-container>
    <Label title="Count" />
    <Label title={count > 1 ? 'Many' : 'One'} />
    <Badge value={count * 2} />
    <bake-container onClick={() => count$.set((value) => value + 1)}>Add</bake-container>
  </bake-container>
}
