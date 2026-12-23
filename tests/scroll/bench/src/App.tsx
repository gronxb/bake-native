import { List, ScrollView, Text, View } from '@bake-native/react';
import './styles.css';

// ScrollBench.kt moves this page: the List by half a row per frame, which binds, measures and draws rows of text, and the ScrollView
// around it a little up and down, which places the sticky views. Its header is slanted, because only then a sticky view is drawn with a matrix.
// The second ScrollView has an ordinary sticky header, so that both can be timed. Nothing else on the page moves.
const ROWS = Array.from({ length: 5000 }, (_, i) => ({
  id: String(i),
  section: i % 10 === 0,
  name: `Asset number ${i + 1}`,
  note: `Row ${i + 1} of the list, with a second line of text`,
  price: `${10 + ((i * 37) % 990)}.42`,
}));
type Row = (typeof ROWS)[number];

const keyOf = (row: Row) => row.id;
const renderRow = ({ item }: { item: Row }) =>
  item.section ? (
    <View className="section">
      <Text className="section-title">{`Section ${item.id}`}</Text>
    </View>
  ) : (
    <View className="row">
      <View className="text">
        <Text className="name" numberOfLines={1}>
          {item.name}
        </Text>
        <Text className="note">{item.note}</Text>
      </View>
      <Text className="price">{item.price}</Text>
    </View>
  );

export default function App() {
  return (
    <View className="page">
      <ScrollView className="upper">
        <View className="head slanted">
          <Text className="title">Scroll bench</Text>
        </View>
        <List
          data={ROWS}
          recycleItems
          itemHeight={64}
          keyExtractor={keyOf}
          renderItem={renderRow}
          style={{ height: 480, flexShrink: 0 }}
        />
        <View className="tail">
          <Text className="note">The page scrolls past this block.</Text>
        </View>
      </ScrollView>
      <ScrollView className="lower">
        <View className="head">
          <Text className="title">Ordinary header</Text>
        </View>
        <View className="tail">
          <Text className="note">Only the header above sticks here.</Text>
        </View>
      </ScrollView>
    </View>
  );
}
