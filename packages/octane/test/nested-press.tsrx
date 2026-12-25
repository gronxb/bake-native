import { Pressable, View } from '@bake-native/octane';

// The screen of tests/nested-press.
export function App({ outer, inner, long, click }) @{
  <Pressable onPress={outer}>
    @if (click) {
      <View onClick={click} />
    } @else {
      <Pressable onPress={inner} onLongPress={long} delayLongPress={500} />
    }
  </Pressable>
}
