/** @jsxImportSource @bake-native/react */
import { Modal, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';
import './styles.css';

// PROBE for #477, never merge. Green = :focus-visible.
export default function App() {
  const [first, setFirst] = useState(true);
  const [open, setOpen] = useState(false);
  const [closes, setCloses] = useState(0);
  const requestClose = () => {
    setCloses((n) => n + 1);
    setOpen(false);
  };
  return (
    <View className="probe-page">
      <Pressable testID="trigger" className="probe-button" onPress={() => setOpen(true)}><Text>Open modal</Text></Pressable>
      <TextInput testID="field" className="probe-field" aria-label="Key field" onSubmitEditing={() => setOpen(true)} />
      <Text>{'close requests: ' + closes}</Text>
      <Modal visible={first} onRequestClose={() => setFirst(false)}>
        <View className="probe-page">
          <Pressable testID="info" className="probe-button"><Text>Info (no onPress)</Text></Pressable>
          <Pressable testID="dismiss" className="probe-button" onPress={() => setFirst(false)}><Text>Dismiss</Text></Pressable>
        </View>
      </Modal>
      <Modal visible={open} onRequestClose={requestClose}>
        <View className="probe-page">
          <Pressable testID="close" className="probe-button" onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
        </View>
      </Modal>
    </View>
  );
}
