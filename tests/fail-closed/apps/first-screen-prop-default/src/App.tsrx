// expect: first-screen-read
// bake: yes
// A root prop without a default: the baked first screen renders without the host's props.
import { Text } from '@bake-native/octane';
export function App({ name, count = 0 }) @{
  <Text>{'Hi ' + name + ' · ' + count}</Text>
}
