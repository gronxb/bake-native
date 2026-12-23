// Rule 4 (aot-template-program) with built-in views. A `View` or `Text` that does more than pass
// its props on stays a component, and a component inside a row keeps the row from being one host
// plan. The oracle test builds this file and checks the reported case mounts without one
// `mount-template-run`.
// expect: aot-template-program 21
import { Text, View } from '@bake-native/octane';

const ROWS = [
  { id: 1, label: 'a' },
  { id: 2, label: 'b' },
  { id: 3, label: 'c' },
  { id: 4, label: 'd' },
];
const tiles = ROWS.map(() => ({ current: null }));

export function App() @{
  <View class="cases">
    <View class="case">
      @for (const r of ROWS; index i; key r.id) {
        <View class="row">
          <View class="tile" ref={tiles[i]} />
          <Text class="label">{r.label}</Text>
        </View>
      }
    </View>
  </View>
}
