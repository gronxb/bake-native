import { Pressable, View } from '@bake-native/octane';
import { useState } from 'octane';

export function App() @{
  const [count, setCount] = useState(0);

  <View class="lp-live-counter">
    <View accessibilityRole="status">{'Count: ' + count}</View>
    <Pressable class="increment" onPress={() => setCount(count + 1)}>
      Increment
    </Pressable>
  </View>
}
