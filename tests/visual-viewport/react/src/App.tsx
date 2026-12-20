import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

function readViewport() {
  const vv = visualViewport;
  return {
    width: vv?.width ?? 0,
    height: vv?.height ?? 0,
    offsetTop: vv?.offsetTop ?? 0,
    scale: vv?.scale ?? 1,
  };
}

// visualViewport (tests/e2e/visual-viewport): reads the deterministic no-keyboard viewport on
// initial render and subscribes to visualViewport `resize` events so keyboard show/hide shrinks
// and restores visualViewport.height.
export default function App() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [initial] = useState(() => readViewport());
  const [vv, setVv] = useState(() => readViewport());
  const [resizes, setResizes] = useState(0);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const target = visualViewport;
    if (!target) return;
    const onResize = () => {
      setVv(readViewport());
      setResizes((n) => n + 1);
    };
    target.addEventListener('resize', onResize);
    return () => target.removeEventListener('resize', onResize);
  }, []);

  const kb = Math.max(0, Math.round(initial.height - vv.height - vv.offsetTop));

  return (
    <View className="page">
      <Text accessibilityRole="heading" aria-level={1} className="title">
        Visual viewport
      </Text>
      <Text className="metric">{`initial: ${Math.round(initial.width)}x${Math.round(initial.height)} s=${initial.scale}`}</Text>
      <Text className="metric">{`vv size: ${Math.round(vv.width)}x${Math.round(vv.height)}`}</Text>
      <Text className="metric">{`vv scale: ${vv.scale}`}</Text>
      <Text className="metric">{`vv resizes: ${resizes}`}</Text>
      <Text className="metric">{`vv kb: ${kb}`}</Text>
      <Text className="metric">{`focused: ${focused ? 'yes' : 'no'}`}</Text>
      <TextInput
        ref={inputRef}
        className="field"
        testID="message"
        accessibilityLabel="Message"
        placeholder="Type here"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <Pressable className="action" onPress={() => inputRef.current?.blur()} accessibilityLabel="Dismiss">
        <Text>Dismiss</Text>
      </Pressable>
      <View className="scroll-spacer">
        {Array.from({ length: 16 }, (_, i) => (
          <Text key={i} className="spacer-row">{`Scroll item ${i + 1}`}</Text>
        ))}
      </View>
    </View>
  );
}
