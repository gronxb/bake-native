// expect: first-screen-read
// target: ios
// bake: yes
import { Text } from '@bake-native/octane';
export function App() @{
  const names = ['Émile', 'Zoe', 'adam'].sort((a, b) => a.localeCompare(b));
  <Text>{names.join(', ')}</Text>
}
