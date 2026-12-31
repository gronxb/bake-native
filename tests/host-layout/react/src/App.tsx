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
      <View className="lines">
        <View className="stack between">
          <Text className="marker" testID="between-1">A1</Text>
          <Text className="marker" testID="between-2">A2</Text>
          <Text className="marker" testID="between-3">A3</Text>
        </View>
        <View className="stack around">
          <Text className="marker" testID="around-1">B1</Text>
          <Text className="marker" testID="around-2">B2</Text>
          <Text className="marker" testID="around-3">B3</Text>
        </View>
        <View className="stack evenly">
          <Text className="marker" testID="evenly-1">C1</Text>
          <Text className="marker" testID="evenly-2">C2</Text>
          <Text className="marker" testID="evenly-3">C3</Text>
        </View>
        <View className="stack reverse start">
          <Text className="marker" testID="start-1">D1</Text>
          <Text className="marker" testID="start-2">D2</Text>
          <Text className="marker" testID="start-3">D3</Text>
        </View>
        <View className="stack reverse end">
          <Text className="marker" testID="end-1">E1</Text>
          <Text className="marker" testID="end-2">E2</Text>
          <Text className="marker" testID="end-3">E3</Text>
        </View>
        <View className="stack reverse baseline">
          <Text className="marker" testID="baseline-1">F1</Text>
          <Text className="marker" testID="baseline-2">F2</Text>
          <Text className="marker" testID="baseline-3">F3</Text>
        </View>
      </View>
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
