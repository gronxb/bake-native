import { List, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';

function Row({ row, hear, count, insert }) @{
  useEffect(() => {
    count(0);
    return () => count(1);
  }, []);
  <View class="row">
    <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
    <TextInput class="field" accessibilityLabel={'Note ' + row} onFocus={() => hear('+' + row)} onBlur={() => hear('-' + row)} onChangeText={(text) => { if (text.endsWith('z')) insert(); }} />
  </View>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [taps, setTaps] = useState(0);
  const [seen, setSeen] = useState('');
  const log = useRef({ rows: [0, 0], heard: '' });
  const show = () => setTimeout(() => setSeen('rows +' + log.current.rows[0] + ' -' + log.current.rows[1] + ' heard' + log.current.heard), 300);
  const hear = (what) => { log.current.heard += ' ' + what; show(); };
  const count = (by) => { log.current.rows[by] += 1; show(); };
  const insert = () => {
    log.current.rows = [0, 0];
    setRows((r) => (r.includes('N') ? r : ['N', ...r]));
  };

  <View class="page">
    <Pressable class="btn" accessibilityLabel="Count" onPress={() => setTaps((n) => n + 1)}><Text>Count</Text></Pressable>
    <Text testID="state">{'Order ' + rows.join('') + ' count ' + taps}</Text>
    <Text testID="seen">{seen}</Text>
    <List style={{ height: '220px' }} data={rows} keyExtractor={(row) => row} itemHeight={44}
      renderItem={({ item }) => <Row row={item} hear={hear} count={count} insert={insert} />} />
  </View>
}
