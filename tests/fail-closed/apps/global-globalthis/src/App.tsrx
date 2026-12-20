// expect: global-navigator
import { Text } from '@bake-native/octane';
export function App() @{
  const ua = globalThis.navigator.userAgent;
  <Text>{ua}</Text>
}
