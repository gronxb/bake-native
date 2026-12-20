// expect: list-variable-height
// Fixed and estimated heights are mutually exclusive even with a bounded viewport.
import { useState } from 'octane';
import { List, View } from '@bake-native/octane';

export function App() @{
  const [h] = useState(48);
  <List style={{ height: 200 }} data={['a', 'b']} itemHeight={h} estimatedItemHeight={48} renderItem={({ item: s }) => <View>{s as string}</View>} />
}
