// expect: first-screen-read
// bake: yes
import { host, Text } from '@bake-native/octane';

export function App() @{
  const name = host.props.name ?? 'there';
  <Text>{'Hi ' + name}</Text>
}
