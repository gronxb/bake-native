// expect: (none)
// A <video> rendered only in a web branch (dead on native, tree-shaken) builds clean, and so
// does a native-only branch with what native refuses on the web side (controls).
const WEB = import.meta.env.BAKE_TARGET === 'web';
import { Text } from '@bake-native/octane';
export function App() @{
  @if (WEB) {
    <video src="https://example.com/clip.mp4" controls />
  } @else {
    <Text>{'Video plays on the web'}</Text>
  }
}
