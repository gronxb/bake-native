// expect: (none)
// bake: yes
// alert / confirm / prompt outside the first render: awaited, returned, through Promise.resolve, and a bare alert.
import { useState } from 'octane';
import { View, Text, Pressable } from '@bake-native/octane';
const ask = (text: string) => confirm(text);

export function App() @{
  const [answer, setAnswer] = useState('');
  const remove = async () => {
    if (await confirm('Delete this item?')) setAnswer('deleted');
    const name = await window.prompt('Rename?', 'item');
    if (name !== null) setAnswer(name);
    await window.alert('Done');
  };
  <View>
    <View>
      <Pressable onPress={remove}>Delete</Pressable>
      <Pressable onPress={() => Promise.resolve(ask('Keep?')).then((ok) => setAnswer(String(ok)))}>Keep</Pressable>
      <Pressable onPress={() => alert('Hello')}>Hello</Pressable>
    </View>
    <Text>{answer}</Text>
  </View>
}
