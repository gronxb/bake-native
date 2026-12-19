// expect: (none)
// bake: yes
// crypto.randomUUID / getRandomValues outside the first render, and a uuid library's feature test.
import { useState } from 'octane';
import { View, Text, Pressable } from '@bake-native/octane';
const newId = () => (typeof crypto !== 'undefined' && typeof crypto.subtle === 'undefined' ? crypto.randomUUID() : '');

export function App() @{
  const [id, setId] = useState('');
  const [bytes, setBytes] = useState('');
  <View>
    <View>
      <Pressable onPress={() => setId(newId())}>New id</Pressable>
      <Pressable onPress={() => setBytes(crypto.getRandomValues(new Uint8Array(4)).join(' '))}>Bytes</Pressable>
    </View>
    <Text>{id + ' ' + bytes}</Text>
  </View>
}
