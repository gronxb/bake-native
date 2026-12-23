/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Typing "z" turns the order of the rows around. A List keeps its slots and mounts each row again in
// the slot of its new place, so the field that the user types in leaves the window.
export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [count, setCount] = useState(0);
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Count" onPress={() => setCount((n) => n + 1)}>
        <Text>Count</Text>
      </Pressable>
      <Text testID="state">{`Order ${rows.join('')} count ${count}`}</Text>
      <List
        style={{ height: 132 }}
        data={rows}
        keyExtractor={(row) => row}
        itemHeight={44}
        renderItem={({ item }) => (
          <View className="row">
            <Text className="name" testID={'row-' + item}>
              {'Row ' + item}
            </Text>
            <TextInput
              className="field"
              accessibilityLabel={'Note ' + item}
              onChangeText={(text) => {
                if (text.endsWith('z')) setRows((r) => [...r].reverse());
              }}
            />
          </View>
        )}
      />
    </View>
  );
}
