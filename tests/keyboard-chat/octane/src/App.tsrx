import { KeyboardAwareScrollView, KeyboardController, Pressable, Text, TextInput, useKeyboardState, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';
import '../../react/src/styles.css';

// The Octane version of tests/keyboard-chat/react.
// More than one screen, so that the field can stand at the upper edge too.
const BELOW = Array.from({ length: 30 }, (_, i) => 30 - i);

export function App() @{
  const reply = useRef(null);
  const [older, setOlder] = useState(0);
  const keyboard = useKeyboardState();
  const above = Array.from({ length: 25 + older }, (_, i) => 55 + older - i);
  <View class="page">
    <View class="top">
      <Text class="status" testID="chat-keyboard">{keyboard.visible ? 'Keyboard: shown' : 'Keyboard: hidden'}</Text>
      <Text class="status" testID="chat-messages">{'Messages: ' + (above.length + BELOW.length)}</Text>
      <View class="controls">
        <Pressable class="control" accessibilityLabel="Low" onPress={() => reply.current?.scrollIntoView({ block: 'end' })}><Text>Low</Text></Pressable>
        <Pressable class="control" accessibilityLabel="High" onPress={() => reply.current?.scrollIntoView({ block: 'start' })}><Text>High</Text></Pressable>
        <Pressable class="control" accessibilityLabel="Older" onPointerDown={(e) => e.preventDefault()} onPress={() => setOlder((n) => n + 5)}><Text>Older</Text></Pressable>
        <Pressable class="control" accessibilityLabel="Dismiss" onPress={() => KeyboardController.dismiss()}><Text>Dismiss</Text></Pressable>
      </View>
    </View>
    <KeyboardAwareScrollView bottomOffset={16} testID="chat" style={{ flexDirection: 'column-reverse' }}>
      @for (const n of above; key n) {
        <View class="row"><Text>{'Message ' + n}</Text></View>
      }
      <View class="row"><TextInput ref={reply} class="input" testID="reply" accessibilityLabel="Reply" placeholder="Reply" /></View>
      @for (const n of BELOW; key n) {
        <View class="row"><Text>{'Message ' + n}</Text></View>
      }
    </KeyboardAwareScrollView>
  </View>
}
