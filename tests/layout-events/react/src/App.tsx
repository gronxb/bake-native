import { useState } from 'react';
import { PixelRatio, Pressable, Text, View, type LayoutChangeEvent } from '@bake-native/react';

export default function App() {
  const [enabled, setEnabled] = useState(true);
  const [reading, setReading] = useState('Pending');
  const [count, setCount] = useState(0);
  function measure({ nativeEvent: { layout } }: LayoutChangeEvent) {
    setReading([layout.x, layout.y, layout.width, layout.height].join(','));
    setCount((n) => n + 1);
  }
  return (
    <View>
      <Pressable onPress={() => setEnabled((e) => !e)}>
        <Text>Toggle listener</Text>
      </Pressable>
      <Text nativeID="listening">{enabled ? 'Listening' : 'Not listening'}</Text>
      <View nativeID="outer">
        <div id="parent">
          <div id="spacer" />
          <Pressable nativeID="box" onLayout={enabled ? measure : undefined}>
            <Text>Measure</Text>
          </Pressable>
          <div style={{ height: 200 }} />
        </div>
      </View>
      <Text nativeID="reading">{reading}</Text>
      <Text nativeID="count">Events {count}</Text>
      <Text nativeID="dpr">Device pixel ratio {PixelRatio.get()}</Text>
    </View>
  );
}
