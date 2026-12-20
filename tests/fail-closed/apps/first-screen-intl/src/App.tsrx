// expect: first-screen-read
// target: ios
// bake: yes
import { Text } from '@bake-native/octane';
export function App() @{
  const price = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(12);
  <Text>{price}</Text>
}
