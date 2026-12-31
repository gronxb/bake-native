import {
  KeyboardAwareScrollView,
  KeyboardController,
  Pressable,
  Text,
  TextInput,
  useKeyboardState,
  View,
} from '@bake-native/react';
import { useRef, useState } from 'react';
import './styles.css';

// More than one screen, so that the field can stand at the upper edge too.
const BELOW = Array.from({ length: 30 }, (_, i) => 30 - i);
const message = (n: number) => (
  <View className="row" key={n}>
    <Text>{`Message ${n}`}</Text>
  </View>
);

// A chat in a KeyboardAwareScrollView with column-reverse: it starts at its last message, and scrollTop counts from there
// up (tests/e2e/scenarios/keyboard-chat). "Low" and "High" put the field at the lower and at the upper edge of the chat.
// "Older" gives the content another height, also while the keyboard is open.
export default function App() {
  const reply = useRef<HTMLInputElement>(null);
  const [older, setOlder] = useState(0);
  const keyboard = useKeyboardState();
  const above = Array.from({ length: 25 + older }, (_, i) => 55 + older - i);
  return (
    <View className="page">
      <View className="top">
        <Text className="status" testID="chat-keyboard">
          {keyboard.visible ? 'Keyboard: shown' : 'Keyboard: hidden'}
        </Text>
        <Text className="status" testID="chat-messages">{`Messages: ${above.length + BELOW.length}`}</Text>
        <View className="controls">
          <Pressable
            className="control"
            accessibilityLabel="Low"
            onPress={() => reply.current?.scrollIntoView({ block: 'end' })}
          >
            <Text>Low</Text>
          </Pressable>
          <Pressable
            className="control"
            accessibilityLabel="High"
            onPress={() => reply.current?.scrollIntoView({ block: 'start' })}
          >
            <Text>High</Text>
          </Pressable>
          <Pressable
            className="control"
            accessibilityLabel="Older"
            onPointerDown={(e) => e.preventDefault()}
            onPress={() => setOlder((n) => n + 5)}
          >
            <Text>Older</Text>
          </Pressable>
          <Pressable className="control" accessibilityLabel="Dismiss" onPress={() => KeyboardController.dismiss()}>
            <Text>Dismiss</Text>
          </Pressable>
        </View>
      </View>
      <KeyboardAwareScrollView bottomOffset={16} testID="chat" style={{ flexDirection: 'column-reverse' }}>
        {above.map(message)}
        <View className="row">
          <TextInput ref={reply} className="input" testID="reply" accessibilityLabel="Reply" placeholder="Reply" />
        </View>
        {BELOW.map(message)}
      </KeyboardAwareScrollView>
    </View>
  );
}
