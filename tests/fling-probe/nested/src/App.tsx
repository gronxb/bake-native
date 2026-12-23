import { ScrollView, View } from '@bake-native/react';
import { Row, ROWS } from '../../Row';

/** The page scrolls. The ScrollView in it is as tall as its content. */
export default function App() {
  return (
    <View>
      <ScrollView style={{ height: 8000 }}>
        {ROWS.map((row) => (
          <Row key={row} row={row} />
        ))}
      </ScrollView>
    </View>
  );
}
