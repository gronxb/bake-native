// SCRATCH, never merge: what a List shows of a card that reaches over the lower edge of its row (#1161).
import { List, Text, View } from '@bake-native/react';
import './styles.css';

type Item = { id: string; name: string };
const cards: Item[] = Array.from({ length: 200 }, (_, i) => ({ id: 'card-' + i, name: 'Card ' + i }));
const colors = ['#ffffff', '#fde68a', '#bfdbfe'];
const keyExtractor = (item: Item) => item.id;

const renderItem = ({ item, index }: { item: Item; index: number }) => (
  <View className="look-card" style={{ backgroundColor: colors[index % 3] }}>
    <Text style={{ fontSize: 16 }}>{item.name}</Text>
    <View className="look-badge">
      <Text style={{ fontSize: 11, color: '#ffffff' }}>{String(index)}</Text>
    </View>
  </View>
);

export default function App() {
  return (
    <View>
      <Text testID="flush-edge" className="look-title">
        0 px between the cards
      </Text>
      <List
        data={cards}
        itemHeight={64}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        style={{ height: 300, backgroundColor: '#f3f4f6' }}
      />
      <Text testID="gap-edge" className="look-title">
        12 px between the cards, inside the row
      </Text>
      <List
        data={cards}
        itemHeight={76}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        style={{ height: 300, backgroundColor: '#f3f4f6' }}
      />
    </View>
  );
}
