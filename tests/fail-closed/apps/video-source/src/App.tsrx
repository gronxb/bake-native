// expect: element-source
// <source> children: native players open the src attribute only (no selection by type / media).
import { View } from '@bake-native/octane';
export function App() @{
  <View>
    <source src="https://example.com/clip.mp4" type="video/mp4" />
  </View>
}
