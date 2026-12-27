import { Modal, Text, useKeyboardState, View } from '@bake-native/octane';
import { useState } from 'octane';

// The page of `modal-keyboard-cases.ts` in core.
export function App({ log, api }) @{
  const [open, setOpen] = useState(false);
  const { height } = useKeyboardState();
  log(height);
  api.open = () => setOpen(true);

  <View style={{ paddingBottom: height }}>
    <Text>{'K ' + height}</Text>
    <Modal visible={open}><Text>Over the page</Text></Modal>
  </View>
}
