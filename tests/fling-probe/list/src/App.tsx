import { List } from '@bake-native/react';
import { Row, ROWS } from '../../Row';

export default function App() {
  return (
    <List
      data={ROWS}
      itemHeight={100}
      keyExtractor={(row) => String(row)}
      renderItem={({ item }) => <Row row={item} />}
      style={{ height: '100vh' }}
    />
  );
}
