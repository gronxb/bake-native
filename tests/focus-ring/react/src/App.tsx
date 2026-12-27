/** @jsxImportSource @bake-native/react */
import { Modal, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Whether the first control of a dialog shows its focus ring (`:focus-visible`): it does after a key opened the
// dialog, and does not after a press. The ring is a fill in a colour that nothing else on the screen has, because
// a test can read it only from a picture: magenta on the page, green in the dialog. A text field always shows its
// ring, so the two fields prove that the picture can show one. The "First" button does nothing: the key that opens
// the dialog can press it when the key goes up.
export default function App() {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState('nothing');
  return (
    <View className="page">
      <Pressable className="control on-page" accessibilityLabel="Open dialog" onPress={() => setOpen(true)}>
        <Text>Open dialog</Text>
      </Pressable>
      <TextInput
        className="field on-page"
        accessibilityLabel="Command"
        onKeyDown={(e) => {
          if (e.key === 'Enter') setOpen(true);
        }}
      />
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <View className="card">
          <Text testID="focused">{`focused ${focused}`}</Text>
          <Pressable
            className="control in-dialog"
            accessibilityLabel="First"
            onFocus={() => setFocused('First')}
            onPress={() => {}}
          >
            <Text>First</Text>
          </Pressable>
          <TextInput className="field in-dialog" accessibilityLabel="Note" onFocus={() => setFocused('Note')} />
        </View>
      </Modal>
    </View>
  );
}
