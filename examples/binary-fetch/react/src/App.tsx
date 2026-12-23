import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';
import { transfer } from '../../src/transfer';
import '../../src/styles.css';

export function App() {
  const [address, setAddress] = useState('');
  const [result, setResult] = useState('Ready');
  const send = async () => {
    setResult('Sending…');
    try {
      setResult(await transfer(address));
    } catch (error) {
      setResult(String(error));
    }
  };
  return (
    <View className="transfer">
      <Text className="title">Binary upload</Text>
      <Text className="details">
        Upload sample.bin and note.txt, then compare a view, an ArrayBuffer and a Blob byte for byte.
      </Text>
      <TextInput
        className="address"
        accessibilityLabel="Server URL"
        placeholder="Local server on port 8792"
        value={address}
        onChangeText={setAddress}
      />
      <Pressable className="send old-font" disabled={result === 'Sending…'} onPress={send}>
        Upload and compare
      </Pressable>
      <Text className="result">{result}</Text>
    </View>
  );
}
