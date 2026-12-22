import { Modal, Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// PROBE for #477, never commit. Green = :focus-visible.
export function App() @{
  const [first, setFirst] = useState(true);
  const [open, setOpen] = useState(false);

  <View class="probe-page">
    <Pressable testID="trigger" class="probe-button" onPress={() => setOpen(true)}><Text>Open modal</Text></Pressable>
    @if (first) {
      <View class="probe-dialog" role="dialog" aria-modal="true" aria-label="First">
        <Pressable testID="info" class="probe-button"><Text>Info (no onPress)</Text></Pressable>
        <Pressable testID="dismiss" class="probe-button" onPress={() => setFirst(false)}><Text>Dismiss</Text></Pressable>
      </View>
    }
    <Modal visible={open} onRequestClose={() => setOpen(false)}>
      <View class="probe-page">
        <Pressable testID="close" class="probe-button" onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
      </View>
    </Modal>
  </View>
}
