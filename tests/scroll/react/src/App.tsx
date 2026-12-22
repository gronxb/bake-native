import { List, ScrollView, Text, View } from '@bake-native/react';
import '../../src/styles.css';

const rows = Array.from({ length: 32 }, (_, index) => ({ id: String(index + 1) }));

function Row({ item }: { item: { id: string } }) {
  return <View className="row"><Text className="line">{item.id}</Text></View>;
}

export default function App() {
  return (
    <View className="probe">
      <View className="lead" />
      <Text className="heading">Scale reference / 13.12 px</Text>
      <Text className="caption">ScrollView</Text>
      <ScrollView testID="inner" style={{ height: 96, flexGrow: 0, flexShrink: 0 }}>
        {rows.map((item) => <Row key={item.id} item={item} />)}
      </ScrollView>
      <Text className="caption">List / middle of row</Text>
      <List data={rows} itemHeight={32} style={{ height: 96, flexShrink: 0 }}
        keyExtractor={(item) => item.id} renderItem={({ item }) => <Row item={item} />} />
      <Text className="caption">List / pinned to end</Text>
      <List data={rows} itemHeight={32} stickyToBottom style={{ height: 96, flexShrink: 0 }}
        keyExtractor={(item) => item.id} renderItem={({ item }) => <Row item={item} />} />
      <View className="tail" />
    </View>
  );
}
