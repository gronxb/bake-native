import { Pressable, Text, View } from '@bake-native/octane';

// PROBE for #477, never merge. Green = :focus-visible. JavaScript focuses "Info" after the mount.
export function App() @{
  <View class="probe-page">
    <View class="probe-dialog" role="dialog" aria-modal="true" aria-label="Plain View dialog">
      <Pressable testID="info" class="probe-button"><Text>Info</Text></Pressable>
      <Pressable testID="other" class="probe-button" onPress={() => {}}><Text>Other</Text></Pressable>
    </View>
  </View>
}
