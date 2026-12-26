import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';
import { followRedirect, stopAtRedirects } from './redirects';
import './styles.css';

export function App() {
  const [address, setAddress] = useState('');
  const [result, setResult] = useState('Ready');
  const run = async (action: (server: string) => Promise<string>) => {
    setResult('Sending…');
    try {
      setResult(await action(address.trim()));
    } catch (error) {
      setResult(String(error));
    }
  };
  const busy = result === 'Sending…';
  return (
    <View className="redirects">
      <Text role="heading" aria-level={1} className="title">
        Fetch redirects
      </Text>
      <Text className="details">
        The server answers with a redirect to a second address. A request can stop there, or follow it.
      </Text>
      <TextInput
        className="address"
        accessibilityLabel="Server URL"
        placeholder="http://192.0.2.1:8792"
        value={address}
        onChangeText={setAddress}
      />
      <Pressable className="send" disabled={busy} onPress={() => run(stopAtRedirects)}>
        Stop at redirects
      </Pressable>
      <Pressable className="send" disabled={busy} onPress={() => run(followRedirect)}>
        Follow a redirect
      </Pressable>
      <Text className="result">{result}</Text>
    </View>
  );
}
