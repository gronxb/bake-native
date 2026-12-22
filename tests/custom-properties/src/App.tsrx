import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

export function App() @{
  const [step, setStep] = useState(0);
  const tokens = step === 0 ? { '--x': '60px', '--X': '120px' } : step === 1 ? { '--x': '160px', '--X': '80px' } : {};

  <View class="sample" style={tokens}>
    <Text>{['Initial widths', 'Changed widths', 'Fallback widths'][step]}</Text>
    <View testID="lower" class="bar lower" />
    <View testID="upper" class="bar upper" />
    <Pressable testID="advance" class="advance" onPress={() => setStep((step + 1) % 3)}>
      <Text>Next widths</Text>
    </Pressable>
  </View>
}
