import { Modal, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// PROBE for #477, never merge. Green = :focus-visible.
export function App() @{
  const [first, setFirst] = useState(true);
  const [open, setOpen] = useState(false);
  const [closes, setCloses] = useState(0);
  // Typing makes a commit, so the field shows its own ring: the proof that a ring can show here at all.
  const [typed, setTyped] = useState('');
  const requestClose = () => {
    setCloses((n) => n + 1);
    setOpen(false);
  };

  <View class="probe-page">
    <Pressable testID="trigger" class="probe-button" onPress={() => setOpen(true)}><Text>Open modal</Text></Pressable>
    <TextInput testID="field" class="probe-field" aria-label="Key field" onChangeText={setTyped} onSubmitEditing={() => setOpen(true)} />
    <Text testID="closes">{'close requests: ' + closes}</Text>
    <Text testID="typed">{'typed: ' + typed}</Text>
    <Modal visible={first} onRequestClose={() => setFirst(false)}>
      <View class="probe-page">
        <Pressable testID="info" class="probe-button"><Text>Info (no onPress)</Text></Pressable>
        <Pressable testID="dismiss" class="probe-button" onPress={() => setFirst(false)}><Text>Dismiss</Text></Pressable>
      </View>
    </Modal>
    <Modal visible={open} onRequestClose={requestClose}>
      <View class="probe-page">
        <Pressable testID="close" class="probe-button" onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
      </View>
    </Modal>
  </View>
}
