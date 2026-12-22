// Rule 2 (aot-for-key): missing, index, constant, item-independent and impure keys.
// expect: aot-for-key 10 13 16 19 22
const ROWS = [{ id: 1, name: 'a' }, { id: 2, name: 'b' }];
const PREFIX = 'row';
import { View } from '@bake-native/octane';
export function App() @{
  const salt = 'k';

  <View>
    @for (const r of ROWS) {
      <View>{r.name}</View>
    }
    @for (const r of ROWS; index i; key i) {
      <View>{r.name}</View>
    }
    @for (const r of ROWS; key 'row') {
      <View>{r.name}</View>
    }
    @for (const r of ROWS; key PREFIX + salt) {
      <View>{r.name}</View>
    }
    @for (const r of ROWS; key r.id + Math.random()) {
      <View>{r.name}</View>
    }
  </View>
}
