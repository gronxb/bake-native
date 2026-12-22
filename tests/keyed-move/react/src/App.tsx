/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open.
export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);
  return (
    <View className="page">
      <View className="actions">
        <Pressable className="btn" accessibilityLabel="Reverse" onPress={() => setRows((r) => [...r].reverse())}>
          <Text>Reverse</Text>
        </Pressable>
        <Pressable
          className="btn"
          accessibilityLabel="Last to top"
          onPress={() => setRows((r) => [...r.slice(-1), ...r.slice(0, -1)])}
        >
          <Text>Last to top</Text>
        </Pressable>
      </View>
      <Text testID="state">{`Order ${rows.join('')} focus ${focus} blur ${blur}`}</Text>
      {rows.map((row) => (
        <View key={row} className="row">
          <Text className="name" testID={'row-' + row}>
            {'Row ' + row}
          </Text>
          <TextInput
            className="field"
            accessibilityLabel={'Note ' + row}
            onFocus={() => setFocus((n) => n + 1)}
            onBlur={() => setBlur((n) => n + 1)}
            onChangeText={(text) => {
              if (text.endsWith('z')) setRows((r) => [...r.filter((other) => other !== row), row]);
            }}
          />
        </View>
      ))}
    </View>
  );
}
