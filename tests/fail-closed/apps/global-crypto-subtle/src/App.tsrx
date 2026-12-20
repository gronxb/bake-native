// expect: global-crypto-subtle
import { Pressable } from '@bake-native/octane';
export function App() @{
  const digest = () => crypto.subtle.digest('SHA-256', new Uint8Array(4));
  <Pressable onPress={digest}>Hash</Pressable>
}
