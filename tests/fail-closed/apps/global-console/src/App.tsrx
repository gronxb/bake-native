// expect: global-console
import { Text } from '@bake-native/octane';
export function App() @{
  console.timeStamp('x');
  <Text>Hi</Text>
}
