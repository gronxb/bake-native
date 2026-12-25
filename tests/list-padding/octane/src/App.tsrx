import { List, Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

const rows = Array.from({ length: 20 }, (_, i) => String(i));

function Button({ label, onPress }) @{
  <Pressable class="btn" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>
}

function Row({ name, item }) @{
  <Text class="row" testID={name + '-' + item}>{name + ' ' + item}</Text>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const list = useRef(null);
  const [more, setMore] = useState(false);

  <View class="page">
    <View class="buttons">
      <Button label="End" onPress={() => list.current?.scrollToEnd({ animated: false })} />
      <Button label="Row 5" onPress={() => list.current?.scrollToIndex({ index: 5, animated: false })} />
      <Button label="More" onPress={() => setMore(true)} />
    </View>
    <Text class="edge" testID="ref-edge">With a ref</Text>
    <List ref={list} class={more ? 'list more' : 'list'} style={{}} data={rows} itemHeight={50}
      renderItem={({ item }) => <Row name="ref" item={item} />} />
    <Text class="edge" testID="plain-edge">Without a ref</Text>
    <List class="list" style={{}} data={rows} itemHeight={50}
      renderItem={({ item }) => <Row name="plain" item={item} />} />
  </View>
}
