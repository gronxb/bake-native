/** @jsxImportSource @bake-native/react */
import { Modal, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import './styles.css';

// PROBE for #477, never commit. Green = :focus-visible.
export default function App() {
  const [first, setFirst] = useState(true);
  const [open, setOpen] = useState(false);
  return (
    <View className="probe-page">
      <Pressable testID="trigger" className="probe-button" onPress={() => setOpen(true)}><Text>Open modal</Text></Pressable>
      {first && (
        <View className="probe-dialog" role="dialog" aria-modal="true" aria-label="First">
          <Pressable testID="info" className="probe-button"><Text>Info (no onPress)</Text></Pressable>
          <Pressable testID="dismiss" className="probe-button" onPress={() => setFirst(false)}><Text>Dismiss</Text></Pressable>
        </View>
      )}
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <View className="probe-page">
          <Pressable testID="close" className="probe-button" onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
        </View>
      </Modal>
    </View>
  );
}
