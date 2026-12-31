import { Modal, Pressable, Text, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import './styles.css';

// A transform-centered alert dialog as shadcn/ui draws it: a fixed overlay over the page, and
// the card centered by `transform: translate(-50%, -50%)`, so its buttons are drawn away from
// their layout boxes. Each handler adds its name to the log; the overlay covers the page button
// "Behind", which a click on it must not reach while the dialog is open (Chromium: the overlay
// is the target). tests/e2e/scenarios/dialog-clicks drives it on every host. The two buttons that
// touch each other at the end of the page are for a press that moves before its release
// (tests/e2e/platform/dialog-clicks/moved-press.e2e.ts).
export default function App() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [behind, setBehind] = useState(0);
  useEffect(() => {
    if (!open || import.meta.env.BAKE_TARGET !== 'web') return;
    const card = document.getElementById('delete-card');
    card?.querySelector('button')?.focus();
    return () => document.getElementById('delete-file')?.focus();
  }, [open]);
  const note = (name: string) => setLog((l) => [...l, name]);
  const openDialog = () => {
    setOpen(true);
    note('opened');
  };
  const closeDialog = (reason: 'cancel' | 'action') => {
    setLog((l) => [...l, reason, 'closed']);
    setOpen(false);
  };
  return (
    <View className="page">
      <Pressable className="button" onPress={() => setBehind((n) => n + 1)} accessibilityLabel="Behind">
        <Text>Behind</Text>
      </Pressable>
      <Pressable nativeID="delete-file" className="button" onPress={openDialog} accessibilityLabel="Delete file">
        <Text>Delete file</Text>
      </Pressable>
      <Modal
        visible={open}
        transparent
        onRequestClose={() => closeDialog('cancel')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeDialog('cancel');
        }}
      >
        <View className="overlay" aria-hidden="true" />
        <View
          nativeID="delete-card"
          className="content"
          role="alertdialog"
          aria-modal="true"
          accessibilityLabel="Delete the file?"
          aria-describedby="dialog-description"
        >
          <Text accessibilityRole="heading" aria-level={2} nativeID="dialog-title" className="title">
            Delete the file?
          </Text>
          <Text nativeID="dialog-description" className="description">
            This removes it from every device.
          </Text>
          <Pressable className="button" onPress={() => note('plain')} accessibilityLabel="Plain button">
            <Text>Plain button</Text>
          </Pressable>
          <View className="footer">
            <Pressable className="button" onPress={() => closeDialog('cancel')} accessibilityLabel="Cancel">
              <Text>Cancel</Text>
            </Pressable>
            <Pressable className="button" onPress={() => closeDialog('action')} accessibilityLabel="Continue">
              <Text>Continue</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Text className="status" role="status">
        {'Log: ' + (log.length ? log.join(', ') : 'empty')}
      </Text>
      <Text className="status" role="status">
        {'Behind pressed ' + behind}
      </Text>
      <View className="neighbours">
        <Pressable className="neighbour" onPress={() => note('left')} accessibilityLabel="Left">
          <Text>Left</Text>
        </Pressable>
        <Pressable className="neighbour" onPress={() => note('right')} accessibilityLabel="Right">
          <Text>Right</Text>
        </Pressable>
      </View>
    </View>
  );
}
