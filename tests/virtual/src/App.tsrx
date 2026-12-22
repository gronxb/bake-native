import { useState } from 'octane';
import { List, Pressable, Text, View } from '@bake-native/octane';

const N = 5000;
const initial = Array.from({ length: N }, (_, i) => ({ id: i, label: 'Row ' + i, value: i }));

function Row(props) @{
  <View class="row" data-index={props.index}>
    <Text class="label">{props.item.label as string}</Text>
    <Text class="value">{String(props.item.value)}</Text>
  </View>
}

export function App() @{
  const [items, setItems, getItems] = useState(initial);
  const [bounded, setBounded] = useState(false);
  <View accessibilityRole="main" class="page">
    <View class="bar">
      <Pressable class="btn" accessibilityRole="button" onPress={() => setItems(getItems().map((r) => ({ ...r, value: r.value + 1 })))}>all</Pressable>
      <Pressable class="btn" accessibilityRole="button" onPress={() => setItems(getItems().map((r, i) => (i === 0 ? { ...r, value: r.value + 1 } : r)))}>first</Pressable>
      <Pressable class="btn" accessibilityRole="button" onPress={() => setBounded(!bounded)}>toggle height</Pressable>
    </View>
    <List
      data={items}
      itemHeight={48}
      style={bounded ? { height: 240 } : undefined}
      renderItem={({ item, index }) => <Row item={item} index={index} />}
    />
  </View>
}
