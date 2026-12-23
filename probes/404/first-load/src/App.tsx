import { defineCustomView, List, Text, TextInput, View, type ViewProps } from '@bake-native/react';
import './styles.css';

const Badge = defineCustomView<ViewProps & { label: string }>({
  name: 'Badge404',
  serializePayload: ({ label }) => ({ label }),
});

const ROWS = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: 'Row ' + (i + 1) }));

/** A list, a text field and a native view that needs a real Android layout for its own children. */
export default function App() {
  return (
    <View nativeID="card" style={{ padding: 8, gap: 8, backgroundColor: '#e0f2fe' }}>
      <Text style={{ fontSize: 16, fontWeight: '700' }}>First screen</Text>
      <List
        data={ROWS}
        itemHeight={28}
        initialCount={6}
        keyExtractor={(row) => row.id}
        style={{ height: 84, backgroundColor: '#ffffff' }}
        renderItem={({ item, index }) => (
          <View style={{ height: 28, justifyContent: 'center', backgroundColor: index % 2 ? '#fde68a' : '#bbf7d0' }}>
            <Text>{item.name}</Text>
          </View>
        )}
      />
      <TextInput value="Text field" style={{ height: 40, backgroundColor: '#ffffff', paddingLeft: 8 }} />
      <Badge label="Native view" style={{ height: 44 }} />
    </View>
  );
}
