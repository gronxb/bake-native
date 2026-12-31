/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Typing "z" turns the order of the rows around. On the web each row keeps its slot. A native List with its own
// height still mounts each row again in the slot of its new place (until the second half of #684), so there the
// field that the user types in leaves the window.
// After "Tap: turn" the next tap on a field does the same with no key before it. A hardware key and
// `adb shell input` end Android's touch mode, and with it the state that #638 needs.
export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [count, setCount] = useState(0);
  const [armed, setArmed] = useState(false);
  const turn = () => {
    setRows((r) => [...r].reverse());
    setArmed(false);
  };
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Count" onPress={() => setCount((n) => n + 1)}>
        <Text>Count</Text>
      </Pressable>
      <Pressable className="btn" accessibilityLabel="Tap: turn" onPress={() => setArmed(true)}>
        <Text>Tap: turn</Text>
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
              onFocus={() => {
                if (armed) turn();
              }}
              onChangeText={(text) => {
                if (text.endsWith('z')) turn();
              }}
            />
          </View>
        )}
      />
    </View>
  );
}
