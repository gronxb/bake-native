import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import './styles.css';

export function App() {
  const socket = useRef<WebSocket | null>(null);
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('Offline');
  const [text, setText] = useState('');
  const [bytes, setBytes] = useState('');
  useEffect(() => () => socket.current?.close(), []);

  function connect(protocol?: string) {
    setText('');
    setBytes('');
    setStatus('Connecting');
    try {
      const ws = new WebSocket(url || 'ws://127.0.0.1:8792', protocol);
      socket.current = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => setStatus('Connected · ' + (ws.protocol || 'no protocol'));
      ws.onmessage = ({ data }) => {
        if (typeof data === 'string') setText(data);
        else setBytes(Array.from(new Uint8Array(data)).join(' · '));
      };
      ws.onclose = ({ code }) => {
        socket.current = null;
        setStatus('Closed · ' + code);
      };
    } catch {
      setStatus('Invalid URL');
    }
  }

  function send() {
    socket.current?.send('안녕, BakeNative!');
    socket.current?.send(new Uint8Array([99, 0, 128, 255, 99]).subarray(1, 4));
  }

  const online = status.startsWith('Connected');
  return (
    <View role="main" className="main">
      <Text className="eyebrow">NETWORK LAB</Text>
      <Text role="heading" aria-level={1} className="h1">WebSocket echo</Text>
      <View className="status">
        <View className={online ? 'light active' : 'light'} />
        <Text>{status}</Text>
      </View>
      <Text className="label">Echo server</Text>
      <TextInput className="input"
        accessibilityLabel="Echo server"
        placeholder="ws://127.0.0.1:8792"
        value={url}
        onChangeText={setUrl}
      />
      <View className="actions">
        <Pressable className="action" disabled={status === 'Connecting'} onPress={online ? send : () => connect('echo')}>
          {online ? 'Send both' : 'Connect'}
        </Pressable>
        {!online && (
          <Pressable className="action close" disabled={status === 'Connecting'} onPress={() => connect()}>
            No protocol
          </Pressable>
        )}
        {online && (
          <Pressable className="action close" onPress={() => socket.current?.close(1000, 'Done')}>
            Disconnect
          </Pressable>
        )}
      </View>
      <View className="reply">
        <Text className="label">Text received</Text>
        <Text className="value">{text || '—'}</Text>
        <Text className="label">Bytes received</Text>
        <Text className="value">{bytes || '—'}</Text>
      </View>
    </View>
  );
}
