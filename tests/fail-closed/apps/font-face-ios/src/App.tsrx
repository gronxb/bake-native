// expect: (none)
// target: ios
// A bundled font with a local() source first: iOS and macOS register @font-face faces.
import { Text } from '@bake-native/octane';
export function App() @{
  <Text class="brand">Brand text</Text>
}
