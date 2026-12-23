/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

// Issue 684, for the proof on main and not for merging: a "z" typed in a row puts one new row N at the
// top of the List, as a message that comes in while the user types does. "rows" counts the row components
// that were mounted and unmounted since that moment. A row that keeps its slot gives +1 -0.
type RowProps = { row: string; hear: (what: string) => void; count: (by: 0 | 1) => void; insert: () => void };

function Row({ row, hear, count, insert }: RowProps) {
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
        onFocus={() => hear('+' + row)}
        onBlur={() => hear('-' + row)}
        onChangeText={(text) => {
          if (text.endsWith('z')) insert();
        }}
      />
    </View>
  );
}

export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [taps, setTaps] = useState(0);
  const [seen, setSeen] = useState('');
  const log = useRef({ rows: [0, 0], heard: '' });
  const show = () =>
    setTimeout(() => setSeen(`rows +${log.current.rows[0]} -${log.current.rows[1]} heard${log.current.heard}`), 300);
  const hear = (what: string) => {
    log.current.heard += ' ' + what;
    show();
  };
  const count = (by: 0 | 1) => {
    log.current.rows[by] += 1;
    show();
  };
  const insert = () => {
    log.current.rows = [0, 0];
    setRows((r) => (r.includes('N') ? r : ['N', ...r]));
  };
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Count" onPress={() => setTaps((n) => n + 1)}>
        <Text>Count</Text>
      </Pressable>
      <Text testID="state">{`Order ${rows.join('')} count ${taps}`}</Text>
      <Text testID="seen">{seen}</Text>
      <List
        style={{ height: 220 }}
        data={rows}
        keyExtractor={(row) => row}
        itemHeight={44}
        renderItem={({ item }) => <Row row={item} hear={hear} count={count} insert={insert} />}
      />
    </View>
  );
}
