// expect: (none)
// A module that imports octane/signals and renders child components: the compiler's warm plan
// (child prefetch) must not bring the DOM runtime into a native bundle.
import { signal$ } from 'octane/signals';

const count$ = signal$(0);

function Label(props) @{
  <bake-text class="label">{props.title as string}</bake-text>
}

function Count() @{
  <bake-text>{count$}</bake-text>
}

export function App() @{
  <bake-container>
    <Label title="Count" />
    <Count />
    <bake-container onClick={() => count$.set((value) => value + 1)}>Add</bake-container>
  </bake-container>
}
