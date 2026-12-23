import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import './styles.css';

/** A counter, a text field and a timer. The last field shows what JavaScript knows; the host reads it. */
export default function App() {
  const [count, setCount] = useState(0);
  const [typed, setTyped] = useState('');
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTicks((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  return (
    <View style={{ backgroundColor: '#bfdbfe' }}>
      <Pressable
        onPress={() => setCount((n) => n + 1)}
        style={{ height: 48, justifyContent: 'center', backgroundColor: '#fde68a' }}
      >
        <Text>{`Tapped ${count} times`}</Text>
      </Pressable>
      <TextInput value={typed} onChangeText={setTyped} style={{ height: 48, backgroundColor: '#ffffff' }} />
      <TextInput
        editable={false}
        value={`count=${count};typed=${typed};ticks=${ticks}`}
        style={{ height: 48, backgroundColor: '#e5e7eb' }}
      />
    </View>
  );
}
