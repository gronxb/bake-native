/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';

// The list opens at its last row. A native host binds those rows on the `.baked` first screen,
// before this code runs, so each slot must learn its row when it starts.
export default function App() {
  const [rows, setRows] = useState(() => Array.from({ length: 32 }, (_, i) => i + 1));
  const [height, setHeight] = useState(240);
  return (
    <View className="page">
      <View className="actions">
        <Pressable className="btn" accessibilityLabel="Add line" onPress={() => setRows((r) => [...r, r.length + 1])}>
          <Text>Add line</Text>
        </Pressable>
        <Pressable
          className="btn"
          accessibilityLabel="Resize"
          onPress={() => setHeight((h) => (h === 240 ? 180 : 240))}
        >
          <Text>Resize</Text>
        </Pressable>
      </View>
      <View testID="lines">
        <List
          style={{ height }}
          data={rows}
          keyExtractor={(row) => String(row)}
          estimatedItemHeight={40}
          stickyToBottom
          renderItem={({ item }) => (
            <View className="line">
              <Text>{'Line ' + item}</Text>
            </View>
          )}
        />
      </View>
    </View>
  );
}
