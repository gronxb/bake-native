// expect: (none)
// target: android
// A bundled TrueType font: Android registers @font-face faces from the app's .ttf / .otf files.
import { Text } from '@bake-native/octane';
export function App() @{
  <Text class="brand">Brand text</Text>
}
