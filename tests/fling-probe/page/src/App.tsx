import { View } from '@bake-native/react';
import { Row, ROWS } from '../../Row';

export default function App() {
  return (
    <View>
      {ROWS.map((row) => (
        <Row key={row} row={row} />
      ))}
    </View>
  );
}
