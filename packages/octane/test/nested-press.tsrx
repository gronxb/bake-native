import { Pressable, View } from '@bake-native/octane';

// The screen of tests/nested-press.
export function App({ outer, outerLong, inner, long, click, off, outerOff }) @{
  <Pressable onPress={outer} onLongPress={outerLong} disabled={outerOff}>
    @if (click) {
      <View onClick={click} />
    } @else {
      <Pressable onPress={inner} onLongPress={long} delayLongPress={500} disabled={off} />
    }
  </Pressable>
}
