import { Modal, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// The Octane version of ../react: whether the first control of a dialog shows its focus ring
// (`:focus-visible`) after a key or a press opened the dialog. The ring is a fill in a colour that nothing
// else on the screen has: magenta on the page, green in the dialog. A text field always shows its ring, so
// the two fields prove that a picture can show one. The "First" button does nothing: the key that opens the
// dialog can press it when the key goes up.
export function App() @{
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState('nothing');

  <View class="page">
    <Pressable class="control on-page" accessibilityLabel="Open dialog" onPress={() => setOpen(true)}><Text>Open dialog</Text></Pressable>
    <TextInput class="field on-page" accessibilityLabel="Command" onKeyDown={(e) => { if (e.key === 'Enter') setOpen(true); }} />
    <Modal visible={open} onRequestClose={() => setOpen(false)}>
      <View class="card">
        <Text testID="focused">{'focused ' + focused}</Text>
        <Pressable class="control in-dialog" accessibilityLabel="First" onFocus={() => setFocused('First')} onPress={() => {}}><Text>First</Text></Pressable>
        <TextInput class="field in-dialog" accessibilityLabel="Note" onFocus={() => setFocused('Note')} />
      </View>
    </Modal>
  </View>
}
