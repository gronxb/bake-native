import { Text, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';

const said = (what) => console.log('NOTOUCH octane called ' + what);

export function App() @{
  const [layout, setLayout] = useState('-');
  const [timer, setTimer] = useState('-');
  const [answer, setAnswer] = useState('-');
  useEffect(() => {
    const end = (value) => { said('fetch'); setAnswer(value); };
    setTimeout(() => { said('timer'); setTimer('yes'); }, 3000);
    setTimeout(() => {
      fetch('https://example.com/').then((response) => end(String(response.status)), () => end('failed'));
    }, 1500);
  }, []);
  <View style={{ padding: 24 }} onLayout={(event) => { said('layout'); setLayout(String(Math.round(event.nativeEvent.layout.width))); }}>
    <Text>{'NOTOUCH layout ' + layout + ' timer ' + timer + ' fetch ' + answer}</Text>
  </View>
}
