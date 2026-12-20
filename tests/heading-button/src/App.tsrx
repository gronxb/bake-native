import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// A heading must preserve its interactive descendant in the accessibility tree.
export function App() @{
  const [open, setOpen] = useState(false);

  <View class="page">
    <Text accessibilityRole="heading" class="title">Shipping</Text>
    <bake-container class="heading" role="heading" aria-level={3}>
      <Pressable class="trigger" testID="returns-trigger" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} accessibilityLabel="What is your return policy?"><Text>What is your return policy?</Text></Pressable>
    </bake-container>
    @if (open) {
      <Text>Returns are free within 30 days.</Text>
    }
  </View>
}
