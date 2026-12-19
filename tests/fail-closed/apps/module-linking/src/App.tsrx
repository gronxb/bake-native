// expect: module-linking
// target: android
// The Linking module in native/linking (bake add linking) has no Android implementation: an Android
// build that calls it fails closed at the spec.
import { NativeModuleRegistry, Pressable } from '@bake-native/octane';

export function App() @{
  <Pressable onPress={() => { NativeModuleRegistry.getEnforcing('Linking').openURL('https://example.com'); }}>Open</Pressable>
}
