/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open. Typing "y" gives the row
// another parent. React then mounts the row again, as on the web.
export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);
  const [other, setOther] = useState('');
  const view = (row: string) => (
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
          if (text.endsWith('y')) setOther(row);
        }}
      />
    </View>
  );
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
      {rows.filter((row) => row !== other).map(view)}
      <View>{rows.filter((row) => row === other).map(view)}</View>
    </View>
  );
}
