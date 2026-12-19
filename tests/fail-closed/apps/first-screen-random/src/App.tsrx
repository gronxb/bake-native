// expect: first-screen-read
// bake: yes
import { Text } from '@bake-native/octane';
export function App() @{
  const tip = ['Drink water', 'Stretch'][Math.floor(Math.random() * 2)];
  <Text>{tip}</Text>
}
