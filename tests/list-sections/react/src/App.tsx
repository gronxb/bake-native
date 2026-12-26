/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, View } from '@bake-native/react';
import type { ListHandle } from '@bake-native/react';
import { useRef, useState } from 'react';

// Three sections of 100 rows. A row of a closed section renders nothing, so it is 0 high. `open` is state outside
// of the data. A pin is a new item in the data: its row shows also while its section is closed.
type Item = { id: string; section: string; pinned?: boolean };
const items: Item[] = ['a', 'b', 'c'].flatMap((section) => [
  { id: section, section },
  ...Array.from({ length: 100 }, (_, i) => ({ id: section + i, section })),
]);

export default function App() {
  const list = useRef<ListHandle>(null);
  const [open, setOpen] = useState('');
  const [data, setData] = useState(items);
  const toggle = (section: string) => () =>
    setOpen((now) => (now.includes(section) ? now.replace(section, '') : now + section));
  const pin = () => setData((now) => now.map((item) => (item.id === 'a50' ? { ...item, pinned: !item.pinned } : item)));
  const button = (label: string, onPress: () => void) => (
    <Pressable className="btn" accessibilityLabel={label} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
  return (
    <View className="page">
      <View className="buttons">
        {button('A', toggle('a'))}
        {button('B', toggle('b'))}
        {button('Pin', pin)}
        {button('Top', () => list.current?.scrollToOffset({ offset: 0, animated: false }))}
        {button('To B', () => list.current?.scrollToIndex({ index: 101, animated: false }))}
      </View>
      <Text className="edge" testID="edge">{`Open: ${open || 'none'}`}</Text>
      <List
        ref={list}
        className="list"
        style={{}}
        data={data}
        keyExtractor={(item) => item.id}
        estimatedItemHeight={40}
        renderItem={({ item }) =>
          item.id === item.section ? (
            <View className="head">
              <Text testID={item.id}>{'Section ' + item.id.toUpperCase()}</Text>
            </View>
          ) : open.includes(item.section) || item.pinned ? (
            <View className="row">
              <Text testID={item.id}>{item.id}</Text>
            </View>
          ) : null
        }
      />
    </View>
  );
}
