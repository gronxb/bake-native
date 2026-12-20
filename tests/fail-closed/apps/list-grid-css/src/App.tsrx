// expect: css-display css-grid
// List v0.1: a list laid out as a grid by its class (a global stylesheet) fails closed,
// rejected by the CSS checker before the first commit.
import './app.css';
import { List, View } from '@bake-native/octane';

export function App() @{
  <List class="grid" data={['a', 'b', 'c']} itemHeight={48} renderItem={({ item: s }) => <View>{s as string}</View>} />
}
