// expect: global-unknown
import { Text } from '@bake-native/octane';
export function App() @{
  const x = someUndeclaredGlobal;
  <Text>{'' + x}</Text>
}
