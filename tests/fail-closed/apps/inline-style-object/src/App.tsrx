// expect: css-property, inline-style-property
// A style object written elsewhere in the file is checked as one written on the element.
import { View } from '@bake-native/octane';

const styles = { card: { width: 40, userSelect: 'none' } };

export function App() @{
  <View style={{ height: 40, ...styles.card }} />
}
