import { Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import '../../src/styles.css';

export default function App() {
  const [step, setStep] = useState(0);
  const tokens = step === 0 ? { '--x': '60px', '--X': '120px' } : step === 1 ? { '--x': '160px', '--X': '80px' } : {};
  return (
    <View className="sample" style={tokens}>
      <Text>{['Initial widths', 'Changed widths', 'Fallback widths'][step]}</Text>
      <View testID="lower" className="bar lower" />
      <View testID="upper" className="bar upper" />
      <Pressable testID="advance" className="advance" onPress={() => setStep((step + 1) % 3)}>
        <Text>Next widths</Text>
      </Pressable>
    </View>
  );
}
