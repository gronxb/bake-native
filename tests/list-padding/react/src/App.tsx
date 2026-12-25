/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, View } from '@bake-native/react';
import type { ListHandle } from '@bake-native/react';
import { useRef, useState } from 'react';

// Issue 1170: the rows of a List lie inside its padding, and the padding scrolls with them, as in a
// scroller of a browser. Without a ref, the web List is the simple one; with a ref, it is the timeline.
const rows = Array.from({ length: 20 }, (_, i) => String(i));

export default function App() {
  const list = useRef<ListHandle>(null);
  const [more, setMore] = useState(false);
  const row = (name: string) => (props: { item: string }) => (
    <Text className="row" testID={name + '-' + props.item}>
      {name + ' ' + props.item}
    </Text>
  );
  const button = (label: string, onPress: () => void) => (
    <Pressable className="btn" accessibilityLabel={label} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
  return (
    <View className="page">
      <View className="buttons">
        {button('End', () => list.current?.scrollToEnd({ animated: false }))}
        {button('Row 5', () => list.current?.scrollToIndex({ index: 5, animated: false }))}
        {button('More', () => setMore(true))}
      </View>
      <Text className="edge" testID="ref-edge">
        With a ref
      </Text>
      <List ref={list} className={more ? 'list more' : 'list'} style={{}} data={rows} itemHeight={50} renderItem={row('ref')} />
      <Text className="edge" testID="plain-edge">
        Without a ref
      </Text>
      <List className="list" style={{}} data={rows} itemHeight={50} renderItem={row('plain')} />
    </View>
  );
}
