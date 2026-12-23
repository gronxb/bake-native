import { List, Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// The list opens at its last row. A native host binds those rows on the `.baked` first screen,
// before this code runs, so each slot must learn its row when it starts.
export function App() @{
  const [rows, setRows] = useState(() => Array.from({ length: 32 }, (_, i) => i + 1));
  const [height, setHeight] = useState(240);

  <View class="page">
    <View class="actions">
      <Pressable class="btn" accessibilityLabel="Add line" onPress={() => setRows((r) => [...r, r.length + 1])}><Text>Add line</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="Resize" onPress={() => setHeight((h) => (h === 240 ? 180 : 240))}><Text>Resize</Text></Pressable>
    </View>
    <View testID="lines">
      <List
        style={{ height }}
        data={rows}
        keyExtractor={(row) => String(row)}
        estimatedItemHeight={40}
        stickyToBottom
        renderItem={({ item }) => <View class="line"><Text>{'Line ' + item}</Text></View>}
      />
    </View>
  </View>
}
