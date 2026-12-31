/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// The hint is open while the field has the focus. A press on the hint takes the focus away, the hint
// closes, and "Delete" moves to its place, under the pointer that is still down. The release must not
// press it: nobody pressed "Delete" (#790).
export default function App() {
  const [open, setOpen] = useState(false);
  const [deleted, setDeleted] = useState(0);
  return (
    <View className="page">
      <Text testID="state">{`Deleted ${deleted} hint ${open ? 'open' : 'closed'}`}</Text>
      <TextInput
        className="field"
        accessibilityLabel="Name"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      />
      {open && (
        <View className="box hint">
          <Text>Type a name</Text>
        </View>
      )}
      <Pressable className="box delete" accessibilityLabel="Delete" onPress={() => setDeleted((n) => n + 1)}>
        <Text>Delete</Text>
      </Pressable>
    </View>
  );
}
