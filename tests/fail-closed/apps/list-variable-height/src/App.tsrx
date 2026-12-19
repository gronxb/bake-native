// expect: list-variable-height
// List v0.1: rows of one fixed height only; a height per row fails closed.
import { List, View } from '@bake-native/octane';

const items = [{ h: 40 }, { h: 80 }];

export function App() @{
  <List data={items} itemHeight={(item) => item.h} renderItem={({ item }) => <View>{String(item.h)}</View>} />
}
