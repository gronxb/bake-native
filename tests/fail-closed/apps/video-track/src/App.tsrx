// expect: element-track, view-prop-unknown
// <track>: text tracks (captions) are not rendered on native targets.
import { View } from '@bake-native/octane';
export function App() @{
  <View src="https://example.com/clip.mp4">
    <track kind="captions" src="https://example.com/captions.vtt" />
  </View>
}
