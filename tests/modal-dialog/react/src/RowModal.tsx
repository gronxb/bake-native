import { Modal, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';

/** A row that clips and moves its content, as a row of a list with swipe actions does. Its Modal covers the window. */
export function RowModal() {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState('none');
  return (
    <View className="clip-row">
      <Pressable className="action" onPress={() => setOpen(true)} accessibilityLabel="Open row modal">
        <Text>Open row modal</Text>
      </Pressable>
      <Modal visible={open} transparent onRequestClose={() => setOpen(false)}>
        <View
          className="row-panel"
          onLayout={({ nativeEvent: { layout } }) => setBox(`${Math.round(layout.width)}x${Math.round(layout.height)}`)}
        >
          <Text className="modal-title">Row modal open</Text>
          <Text className="modal-info" testID="row-size">
            {`row modal: ${box}`}
          </Text>
          <Pressable className="action modal-close" onPress={() => setOpen(false)} accessibilityLabel="Close row modal">
            <Text>Close row modal</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}
