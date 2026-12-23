import { List, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

function Row({ row, onFocus, onTurn }) @{
  <View class="row">
    <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
    <TextInput class="field" accessibilityLabel={'Note ' + row} onFocus={onFocus}
      onChangeText={(text) => { if (text.endsWith('z')) onTurn(); }} />
  </View>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [count, setCount] = useState(0);
  const [armed, setArmed] = useState(false);
  const turn = () => {
    setRows((r) => [...r].reverse());
    setArmed(false);
  };
  const focused = () => {
    if (armed) turn();
  };

  <View class="page">
    <Pressable class="btn" accessibilityLabel="Count" onPress={() => setCount((n) => n + 1)}><Text>Count</Text></Pressable>
    <Pressable class="btn" accessibilityLabel="Tap: turn" onPress={() => setArmed(true)}><Text>Tap: turn</Text></Pressable>
    <Text testID="state">{'Order ' + rows.join('') + ' count ' + count}</Text>
    <List style={{ height: '132px' }} data={rows} keyExtractor={(row) => row} itemHeight={44}
      renderItem={({ item }) => <Row row={item} onFocus={focused} onTurn={turn} />} />
  </View>
}
