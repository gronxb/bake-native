import { useEffect, useState } from 'react';
import { List, Pressable, Text, host } from '@bake-native/react';

// bake-abi tests/react_list.rs. Every row keeps the item it was mounted for and its presses in
// its own state and logs its layout; the `shift` host event shows other items in the same slots
// without a scroll.
const rows = Array.from({ length: 500 }, (_, index) => ({ id: 'row ' + index }));
const recycleViews = import.meta.env.VITE_BAKE_RECYCLE_VIEWS !== '0';

function Row({ item }: { item: { id: string } }) {
  const [mountedFor] = useState(item.id);
  const [presses, setPresses] = useState(0);
  return (
    <Pressable
      style={{ height: 48 }}
      accessibilityLabel={item.id}
      onLayout={() => console.log('layout ' + item.id)}
      onPress={() => {
        console.log('press ' + item.id + ' ' + presses);
        setPresses(presses + 1);
      }}
    >
      <Text style={{ fontSize: 14 }}>{item.id + ': ' + presses + ' from ' + mountedFor}</Text>
    </Pressable>
  );
}

export default function App() {
  const [from, setFrom] = useState(0);
  useEffect(() => host.on('shift', () => setFrom((value) => value + 100)), []);
  return (
    <List
      data={rows.slice(from)}
      itemHeight={48}
      keyExtractor={(row) => row.id}
      recycleViews={recycleViews}
      renderItem={({ item }) => <Row item={item} />}
    />
  );
}
