// expect: (none)
// An HTML tag is refused in any branch (view-video-web-branch).
import { View, Text } from '@bake-native/octane';
const WEB = import.meta.env.BAKE_TARGET === 'web';

export function App() @{
  const web = import.meta.env.BAKE_TARGET === 'web';
  if (web) document.title = 'web only';
  const hasFetch = typeof fetch !== 'undefined';
  const nav = globalThis.navigator ? 'nav' : 'none';
  <>
  <View class="m">
    @if (WEB) {
      <Text>{'web ' + hasFetch + nav}</Text>
    } @else {
      <Text>{'native ' + hasFetch + nav}</Text>
    }
    <View title="kept for the web build">Tip</View> // bake-allow view-prop-unknown
    // bake-allow event-onPointer
    <View onPointerMove={() => {}}>Drag</View>
  </View>
  <style>
    .m { display: flex; flex-direction: column; }
    @supports not (-bake-native: true) {
      .m:hover { position: sticky; z-index: 2; box-shadow: 0 1px black; }
    }
  </style>
  </>
}
