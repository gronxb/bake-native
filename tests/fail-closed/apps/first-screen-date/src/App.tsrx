// expect: first-screen-read
// bake: yes
// The first render reads the clock: a baked first screen cannot know it.
import { Text } from '@bake-native/octane';
export function App() @{
  const year = new Date(Date.now()).getFullYear();
  <Text>{'© ' + year}</Text>
}
