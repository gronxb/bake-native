// expect: first-screen-read
// bake: yes
// The root's props read whole: the key the first render reads has no default.
import { Text } from '@bake-native/octane';
export function App(props) @{
  <Text>{'Hi ' + props.name}</Text>
}
