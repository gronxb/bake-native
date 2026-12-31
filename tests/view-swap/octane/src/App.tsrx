import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

function Action({ name, look }) @{
  <Pressable class="action" accessibilityLabel={name}><View class={look} /></Pressable>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [busy, setBusy] = useState(true);

  <View class="page">
    <Pressable class="btn" accessibilityLabel="Swap" onPress={() => setBusy((b) => !b)}><Text>Swap</Text></Pressable>
    <View class="row">
      @if (busy) {
        <Action name="Stop" look="stop" />
      }
      @if (!busy) {
        <Action name="Send" look="send" />
      }
    </View>
    <Pressable class="btn" accessibilityLabel="Undo" hidden={busy}><Text>Undo</Text></Pressable>
    <Pressable class="btn" accessibilityLabel="Help"><Text>Help</Text></Pressable>
  </View>
}
