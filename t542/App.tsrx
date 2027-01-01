import { Modal, Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import './styles.css';

const tell = (at, e) => globalThis.heard?.(at, e);

export function App() @{
  const [open, setOpen] = useState(false);
  <View>
    <Pressable nativeID="open" onPress={() => setOpen(true)}><Text>Open</Text></Pressable>
    <Modal visible={open} transparent={true} onRequestClose={() => { globalThis.askedToClose = true; setOpen(false); }} onKeyDown={(e) => tell('modal', e)}>
      <Pressable nativeID="a"><Text>A</Text></Pressable>
      <Pressable nativeID="b"><Text>B</Text></Pressable>
      <Pressable nativeID="c"><Text>C</Text></Pressable>
    </Modal>
  </View>
}
