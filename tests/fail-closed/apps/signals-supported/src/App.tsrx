// expect: (none)
// Signals on native targets. Handles bind host props, text and top-level `style` values; reads
// during render re-render the component. useSignal$, createScope and createFamily build too.
import { createFamily, createScope, derived$, signal$ } from 'octane/signals';
import { useSignal$ } from 'octane/signals/client';

const count$ = signal$(1);
const tone$ = derived$(() => (count$.get() > 1 ? 'v many' : 'v'));
const color$ = derived$(() => (count$.get() > 1 ? 'red' : 'black'));
const scope = createScope({ scopeKey: 'fixture' });
const scoped$ = scope.signal$('scoped', 0);
const rows = createFamily(scope, (id: number) => scope.signal$(null, id));

export function App() @{
  const local$ = useSignal$(0);
  const row$ = rows.get(2);
  <bake-container class="m">
    <bake-text class={tone$}>{count$}</bake-text>
    {/* bake-allow aot-signals -- a read during render must still build on native: this fixture checks it */}
    <bake-text>{count$.get() > 1 ? 'many' : 'one'}</bake-text>
    <bake-text style={{ color: color$ }}>{local$}</bake-text>
    <bake-text>{scoped$}</bake-text>
    <bake-text>{row$}</bake-text>
    <bake-container onClick={() => { count$.set((value) => value + 1); local$.set((value) => value + 1); scoped$.set(1); }}>Add</bake-container>
  </bake-container>
}
