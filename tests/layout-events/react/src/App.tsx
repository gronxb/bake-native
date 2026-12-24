import { useState } from 'react';
import { Image, Pressable, Text, View } from '@bake-native/react';

// Proof page for #879, not for main. No text below has an id, a label or a press of its own.
const CARD =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3C/svg%3E';
const bold = { fontWeight: '700' } as const;

export default function App() {
  const [n, setN] = useState(0);
  const changed = n > 0;
  return (
    <View style={{ padding: 20, gap: 16 }}>
      <Pressable testID="change" onPress={() => setN((v) => v + 1)} style={{ width: 160, height: 44 }}>
        <Text>Change</Text>
      </Pressable>
      <Text style={{ display: 'block', width: 330 }}>
        Paid <Text style={bold}>{changed ? '40 EUR' : '30 EUR'}</Text> {changed ? 'yesterday' : 'today'}
      </Text>
      <Text style={{ display: 'block', width: 330 }}>
        Card <Image source={CARD} alt="Visa" style={{ display: 'inline-block', width: 24, height: 16 }} /> ends{' '}
        <Text style={bold}>{changed ? '43' : '42'}</Text> {changed ? 'refused' : 'accepted'}
      </Text>
      <Text style={{ width: 190, height: 20 }}>{`Held ${n}`}</Text>
      <Pressable accessibilityRole="button" style={{ width: 190, height: 44 }}>
        <View role="group">
          <Text style={{ width: 150, height: 20 }}>{`Orders ${n}`}</Text>
        </View>
      </Pressable>
    </View>
  );
}
