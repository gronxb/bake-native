// expect: first-screen-empty
// bake: yes
// Nothing shows until the effect has run.
import { useEffect, useState } from 'octane';
import { Text, View } from '@bake-native/octane';
export function App() @{
  const [name, setName] = useState('');
  useEffect(() => setName('Ada'), []);
  <View style={{ padding: 16 }}>
    <Text>{name}</Text>
  </View>
}
