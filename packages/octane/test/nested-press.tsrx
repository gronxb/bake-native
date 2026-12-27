import { Pressable, View } from '@bake-native/octane';

// The screen of tests/nested-press.
export function App({ outer, outerLong, inner, long, click, off, outerOff, badge }) @{
  <Pressable onPress={outer} onLongPress={outerLong} disabled={outerOff}>
    @if (badge || click) {
      <View onClick={click} style={{ position: 'relative', zIndex: 1 }} />
    } @else {
      <Pressable onPress={inner} onLongPress={long} delayLongPress={500} disabled={off} />
    }
  </Pressable>
}
