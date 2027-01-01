import { Modal, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import '../../src/styles.css';

const tell = (at: string, e: unknown) => (globalThis as any).heard?.(at, e);

export default function App() {
  const [open, setOpen] = useState(false);
  const close = () => {
    (globalThis as any).askedToClose = true;
    setOpen(false);
  };
  return (
    <View>
      <Pressable nativeID="open" onPress={() => setOpen(true)}>
        <Text>Open</Text>
      </Pressable>
      <Modal visible={open} transparent={true} onRequestClose={close} onKeyDown={(e) => tell('modal', e)}>
        <Pressable nativeID="a">
          <Text>A</Text>
        </Pressable>
        <Pressable nativeID="b">
          <Text>B</Text>
        </Pressable>
        <Pressable nativeID="c">
          <Text>C</Text>
        </Pressable>
      </Modal>
    </View>
  );
}
