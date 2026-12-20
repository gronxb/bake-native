// expect: list-grid
// List v0.1: one column only; columns fail closed.
import { List, View } from '@bake-native/octane';

export function App() @{
  <List data={['a', 'b', 'c']} itemHeight={48} numColumns={3} renderItem={({ item: s }) => <View>{s as string}</View>} />
}
