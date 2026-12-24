import { Image, type LayoutChangeEvent, Modal, Pressable, Text, View, type ViewRef } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

// 48 x 24 px. The image has no size of its own in the page, so the box around it changes when it has loaded.
const PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAYAQAAAACUhkNxAAAADElEQVR42mNgGBoAAACoAAEvJUq9AAAAAElFTkSuQmCC';

const size = ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
  Math.round(layout.width) + 'x' + Math.round(layout.height);

// Both boxes get their final size from the host, after the last commit of this code. Nothing else here
// may set state: any commit would read the boxes again and hide a missing event (#579).
export default function App() {
  const [photo, setPhoto] = useState('');
  const [image, setImage] = useState('');
  const button = useRef<ViewRef>(null);
  /** Where the button is in the window, told to the test: the modal starts at the window's corner. */
  const [open, setOpen] = useState<string | null>(null);
  const [modal, setModal] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setPhoto(PHOTO), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View className="page">
      <Text>{'Image told ' + image}</Text>
      {photo ? (
        <View className="photo" onLayout={(event) => setImage(size(event))}>
          <Image source={{ uri: photo }} alt="Photo" />
        </View>
      ) : null}
      <Pressable
        ref={button}
        className="open"
        accessibilityLabel="Open"
        onPress={() => button.current?.measureInWindow((x, y) => setOpen(x + ',' + y))}
      >
        <Text>Open</Text>
      </Pressable>
      <Modal visible={open !== null} onRequestClose={() => setOpen(null)}>
        <View className="modal" onLayout={(event) => setModal(size(event))}>
          <Pressable className="inset" accessibilityLabel="Inset box" onPress={() => setOpen(null)}>
            <Text testID="modal-told">{'Modal told ' + modal}</Text>
            <Text testID="open-at">{'Open at ' + open}</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}
