// expect: css-filter-function
// `filter` in an inline style, for a box without children too.
import { View } from '@bake-native/octane';
export function App() @{
  <View style={{ width: 40, height: 40, filter: 'grayscale(1)' }} />
}
