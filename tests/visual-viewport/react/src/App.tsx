import {
  KeyboardAvoidingView,
  KeyboardController,
  Pressable,
  Text,
  TextInput,
  View,
  useKeyboardState,
  useWindowDimensions,
} from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

function Readings() {
  const window = useWindowDimensions();
  const [initial] = useState(window);
  const keyboard = useKeyboardState();
  const kb = Math.round(keyboard.height);
  const height = Math.max(0, Math.round(window.height - keyboard.height));
  const [resizes, setResizes] = useState(0);

  const previous = useRef({ width: window.width, height });
  useEffect(() => {
    if (previous.current.width === window.width && previous.current.height === height) return;
    previous.current = { width: window.width, height };
    setResizes((count) => count + 1);
  }, [window.width, height]);

  return (
    <>
      <Text className="metric">{`initial: ${Math.round(initial.width)}x${Math.round(initial.height)} s=1`}</Text>
      <Text className="metric">{`vv size: ${Math.round(window.width)}x${height}`}</Text>
      <Text className="metric">vv scale: 1</Text>
      <Text className="metric">{`vv resizes: ${resizes}`}</Text>
      <Text className="metric">{`vv kb: ${kb}`}</Text>
    </>
  );
}

// A 100vh box behind the page. Its size comes from layout, not from useWindowDimensions(), so the two
// readings differ when a resize reaches only one of them.
function PageSize() {
  const [size, setSize] = useState('0x0');
  return (
    <View
      className="viewport-box"
      onLayout={({ nativeEvent: { layout } }) => setSize(`${Math.round(layout.width)}x${Math.round(layout.height)}`)}
    >
      <Text className="page-size">{`page: ${size}`}</Text>
    </View>
  );
}

export default function App() {
  const [focused, setFocused] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <KeyboardAvoidingView className="page">
      <Text accessibilityRole="heading" aria-level={1} className="title">
        Visual viewport
      </Text>
      <PageSize />
      {mounted && <Readings />}
      <Text className="metric">{`focused: ${focused ? 'yes' : 'no'}`}</Text>
      <TextInput
        className="field"
        testID="message"
        accessibilityLabel="Message"
        placeholder="Type here"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <Pressable className="action" onPress={() => KeyboardController.dismiss()} accessibilityLabel="Dismiss">
        <Text>Dismiss</Text>
      </Pressable>
      <View className="scroll-spacer">
        {Array.from({ length: 16 }, (_, i) => (
          <Text key={i} className="spacer-row">{`Scroll item ${i + 1}`}</Text>
        ))}
      </View>
    </KeyboardAvoidingView>
  );
}
