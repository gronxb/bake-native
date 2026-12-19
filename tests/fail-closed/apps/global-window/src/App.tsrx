// expect: global-window
import { Text } from '@bake-native/octane';
export function App() @{
  const w = window.innerWidth;
  <Text>{'' + w}</Text>
}
