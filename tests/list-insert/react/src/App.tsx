/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

// Issue 684: a "z", "글" or "하" typed in a row puts one new row N at the top of the List, as a message
// that comes in while the user types does. "하" is the middle of 한 on a Korean keyboard. "rows" counts the
// row components that were mounted and unmounted since that moment. Every row that stays on the screen
// stays mounted, so the answer is +1 -0.
// "Own height" gives the List a height, so it scrolls by itself: a native list on a phone.
const first = ['A', 'B', 'C', 'D', 'E', 'F'];
type RowProps = { row: string; count: (by: 0 | 1) => void; insert: () => void };

function Row({ row, count, insert }: RowProps) {
  useEffect(() => {
    count(0);
    return () => count(1);
  }, []);
  return (
    <View className="row">
      <Text className="name" testID={'row-' + row}>
        {'Row ' + row}
      </Text>
      <TextInput
        className="field"
        accessibilityLabel={'Note ' + row}
        onChangeText={(text) => {
          if (/(z|글|하)$/i.test(text)) insert();
        }}
      />
    </View>
  );
}

export default function App() {
  const [rows, setRows] = useState(first);
  const [own, setOwn] = useState(false);
  const [seen, setSeen] = useState('');
  const mounts = useRef([0, 0]);
  const count = (by: 0 | 1) => {
    mounts.current[by] += 1;
    setTimeout(() => setSeen(`rows +${mounts.current[0]} -${mounts.current[1]}`), 300);
  };
  const insert = () => {
    mounts.current = [0, 0];
    setRows((r) => (r.includes('N') ? r : ['N', ...r]));
  };
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Start again" onPress={() => setRows(first)}>
        <Text>Start again</Text>
      </Pressable>
      <Pressable className="btn" accessibilityLabel="Own height" onPress={() => setOwn(true)}>
        <Text>Own height</Text>
      </Pressable>
      <Text testID="state">{`${own ? 'Own order' : 'Order'} ${rows.join('')}`}</Text>
      <Text testID="seen">{seen}</Text>
      {own ? (
        <List
          style={{ height: 220 }}
          data={rows}
          keyExtractor={(row) => row}
          itemHeight={44}
          renderItem={({ item }) => <Row row={item} count={count} insert={insert} />}
        />
      ) : (
        <List
          data={rows}
          keyExtractor={(row) => row}
          itemHeight={44}
          renderItem={({ item }) => <Row row={item} count={count} insert={insert} />}
        />
      )}
    </View>
  );
}
