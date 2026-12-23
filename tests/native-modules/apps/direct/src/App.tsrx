// modules: Clipboard
// A direct call of the native module (@bake-native/octane) needs it linked too.
import { NativeModuleRegistry, Pressable } from '@bake-native/octane';

export function App() @{
  <Pressable onPress={() => { NativeModuleRegistry.getEnforcing('Clipboard').writeText('hi'); }}>Copy</Pressable>
}
