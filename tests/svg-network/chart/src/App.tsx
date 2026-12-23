import { View } from '@bake-native/react';
import { HoursChart } from './HoursChart.tsx';

export default function App() {
  return (
    <View style={{ flex: 1, backgroundColor: 'white', padding: 24 }}>
      <HoursChart />
    </View>
  );
}
