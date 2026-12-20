import { Image, List, Pressable, Switch, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

const marker = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2216%22%3E%3Crect width=%2224%22 height=%2216%22 fill=%22%2300897b%22/%3E%3C/svg%3E';
const methods = ['Standard delivery', 'Express delivery'];

// A heading must preserve its interactive descendant in the accessibility tree.
export function App() @{
  const [open, setOpen] = useState(false);
  const [notify, setNotify] = useState(false);

  <View class="page">
    <Text aria-level={1} class="title">Shipping</Text>
    <bake-container class="heading" role="heading" aria-level={3}>
      <Pressable class="trigger" testID="returns-trigger" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} accessibilityLabel="What is your return policy?"><Text>What is your return policy?</Text></Pressable>
    </bake-container>
    @if (open) {
      <Text>Returns are free within 30 days.</Text>
    }
    <TextInput accessibilityLabel="Postal code" placeholder="Postal code" style={{ height: 40 }} />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Switch accessibilityLabel="Delivery alerts" value={notify} onValueChange={setNotify} />
      <Text>Delivery alerts</Text>
    </View>
    <Image source={{ uri: marker }} alt="Shipping zone" style={{ width: 24, height: 16 }} />
    <List
      style={{ height: 64 }}
      data={methods}
      itemHeight={32}
      renderItem={({ item }) => <Text>{item}</Text>}
    />
  </View>
}
