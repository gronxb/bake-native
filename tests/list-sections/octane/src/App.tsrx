import { List, Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

const items = ['a', 'b', 'c'].flatMap((section) => [
  { id: section, section },
  ...Array.from({ length: 100 }, (_, i) => ({ id: section + i, section })),
]);

function Button({ label, onPress }) @{
  <Pressable class="btn" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const list = useRef(null);
  const [open, setOpen] = useState('');
  const [data, setData] = useState(items);
  const [fills, setFills] = useState(false);
  const toggle = (section) => () =>
    setOpen((now) => (now.includes(section) ? now.replace(section, '') : now + section));
  const pin = () =>
    setData((now) => now.map((item) => (item.id === 'a50' ? { ...item, pinned: !item.pinned } : item)));

  <>
    <View class="page">
      <View class="buttons">
        <Button label="A" onPress={toggle('a')} />
        <Button label="B" onPress={toggle('b')} />
        <Button label="Pin" onPress={pin} />
        <Button label="Top" onPress={() => list.current?.scrollToOffset({ offset: 0, animated: false })} />
        <Button label="To B" onPress={() => list.current?.scrollToIndex({ index: 101, animated: false })} />
        <Button label="Fill" onPress={() => setFills((now) => !now)} />
      </View>
      <Text class="edge" testID="edge">{'Open: ' + (open || 'none')}</Text>
      <List ref={list} class={fills ? 'list fill' : 'list'} style={{}} data={data} keyExtractor={(item) => item.id} estimatedItemHeight={40}
        renderItem={({ item }) => item.id === item.section
          ? <View class="head"><Text testID={item.id}>{'Section ' + item.id.toUpperCase()}</Text></View>
          : open.includes(item.section) || item.pinned
            ? <View class="row"><Text testID={item.id}>{item.id}</Text></View>
            : null} />
    </View>
    <View class="corner" testID="corner" />
  </>
}
