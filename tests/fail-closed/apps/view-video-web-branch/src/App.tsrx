// expect: element-video
// Shared source has no HTML tags, also in a branch that native never runs (#235).
// `view-video-web-file` has the <video> in a .web.tsrx file.
const WEB = import.meta.env.BAKE_TARGET === 'web';
import { Text } from '@bake-native/octane';
export function App() @{
  @if (WEB) {
    <video src="https://example.com/clip.mp4" controls />
  } @else {
    <Text>{'Video plays on the web'}</Text>
  }
}
