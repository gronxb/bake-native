// expect: first-screen-read
// bake: yes
import { Text } from '@bake-native/octane';
export function App() @{
  const id = crypto.randomUUID();
  <Text>{id}</Text>
}
