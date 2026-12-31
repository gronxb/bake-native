import { List, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';

const first = ['A', 'B', 'C', 'D', 'E', 'F'];

function Row({ row, count, insert }) @{
  useEffect(() => {
    count(0);
    return () => count(1);
  }, []);
  <View class="row">
    <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
    <TextInput class="field" accessibilityLabel={'Note ' + row} onChangeText={(text) => { if (text.endsWith('z')) insert(); }} />
  </View>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [rows, setRows] = useState(first);
  const [seen, setSeen] = useState('');
  const mounts = useRef([0, 0]);
  const count = (by) => {
    mounts.current[by] += 1;
    setTimeout(() => setSeen('rows +' + mounts.current[0] + ' -' + mounts.current[1]), 300);
  };
  const insert = () => {
    mounts.current = [0, 0];
    setRows((r) => (r.includes('N') ? r : ['N', ...r]));
  };

  <View class="page">
    <Pressable class="btn" accessibilityLabel="Start again" onPress={() => setRows(first)}><Text>Start again</Text></Pressable>
    <Text testID="state">{'Order ' + rows.join('')}</Text>
    <Text testID="seen">{seen}</Text>
    <List data={rows} keyExtractor={(row) => row} itemHeight={44}
      renderItem={({ item }) => <Row row={item} count={count} insert={insert} />} />
  </View>
}
