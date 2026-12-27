/** @jsxImportSource @bake-native/react */
import { Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';

// As a composer does: Stop goes away and Send comes in at the same place. Nothing else on the page
// changes, so a host that does not draw the row again still shows Stop, or nothing.
function Action({ name, look }: { name: string; look: string }) {
  return (
    <Pressable className="action" accessibilityLabel={name}>
      <View className={look} />
    </Pressable>
  );
}

export default function App() {
  const [busy, setBusy] = useState(true);
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Swap" onPress={() => setBusy((b) => !b)}>
        <Text>Swap</Text>
      </Pressable>
      <View className="row">
        {busy ? <Action name="Stop" look="stop" /> : null}
        {busy ? null : <Action name="Send" look="send" />}
      </View>
      <Pressable className="btn" accessibilityLabel="Undo" hidden={busy}>
        <Text>Undo</Text>
      </Pressable>
      <Pressable className="btn" accessibilityLabel="Help">
        <Text>Help</Text>
      </Pressable>
    </View>
  );
}
