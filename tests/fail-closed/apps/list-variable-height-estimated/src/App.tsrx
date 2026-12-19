// expect: list-variable-height
// List v0.1: an estimated height (measured rows) is the variable-height list of v0.2.
import { useState } from 'octane';
import { List, View } from '@bake-native/octane';

export function App() @{
  const [h] = useState(48);
  <List data={['a', 'b']} itemHeight={h} estimatedItemHeight={48} renderItem={({ item: s }) => <View>{s as string}</View>} />
}
