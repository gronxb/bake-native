import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';
import { transfer } from './transfer';
import './styles.css';

export function App() @{
  const [address, setAddress, getAddress] = useState('');
  const [result, setResult] = useState('Ready');
  const send = async () => {
    setResult('Sending…');
    try {
      setResult(await transfer(getAddress()));
    } catch (error) {
      setResult(String(error));
    }
  };
  <View class="transfer old-font">
    <Text class="title">Binary upload</Text>
    <Text class="details">Upload sample.bin and note.txt, then compare a view, an ArrayBuffer and a Blob byte for byte.</Text>
    <TextInput class="address" accessibilityLabel="Server URL" placeholder="Local server on port 8792" value={address} onChangeText={setAddress} />
    <Pressable class="send" disabled={result === 'Sending…'} onPress={send}>Upload and compare</Pressable>
    <Text class="result">{result}</Text>
  </View>
}
