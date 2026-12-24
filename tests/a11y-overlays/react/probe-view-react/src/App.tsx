/** @jsxImportSource @bake-native/react */
import { Pressable, Text, View } from '@bake-native/react';
import './styles.css';

// PROBE for #477, never merge. Green = :focus-visible. JavaScript focuses "Info" after the mount.
export default function App() {
  return (
    <View className="probe-page">
      <View className="probe-dialog" role="dialog" aria-modal="true" aria-label="Plain View dialog">
        <Pressable testID="info" className="probe-button"><Text>Info</Text></Pressable>
        <Pressable testID="other" className="probe-button" onPress={() => {}}><Text>Other</Text></Pressable>
      </View>
    </View>
  );
}
