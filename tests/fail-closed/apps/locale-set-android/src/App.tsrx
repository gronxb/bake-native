// expect: (none)
// target: android
import { setLocale, Pressable } from '@bake-native/octane';

export function App() @{
  <Pressable onPress={() => setLocale(null)}>Reset language</Pressable>
}
