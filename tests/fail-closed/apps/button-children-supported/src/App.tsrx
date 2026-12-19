// expect: (none)
// A styled <Pressable> with element content (an icon beside its label, an icon alone, a block
// child) is laid out and drawn as a container, as in Chromium.
import { View, Text, Pressable } from '@bake-native/octane';
export function App() @{
  <>
  <View class="row">
    <Pressable class="button" onPress={() => {}}>
      <svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 12h14" stroke="currentColor" /></svg>
      <Text>Add</Text>
    </Pressable>
    <Pressable class="icon" accessibilityLabel="Close" onPress={() => {}}>
      <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" /></svg>
    </Pressable>
    <Pressable class="card" onPress={() => {}}>
      <Text class="title">Release</Text>
      <Text class="note">2026.11.28</Text>
    </Pressable>
  </View>
  <style>
    .row { display: flex; gap: 8px; align-items: center; }
    .button { display: flex; flex-direction: row; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 1px solid #d4d4d8; border-radius: 8px; background-color: #fff; }
    .icon { width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px; background-color: #f4f4f5; }
    .card { padding: 8px 12px; border: 1px solid #d4d4d8; border-radius: 8px; background-color: #fff; text-align: left; }
    .title { font-weight: 600; }
    .note { font-size: 12px; color: #71717a; }
  </style>
  </>
}
