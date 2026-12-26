import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// The value and the placeholder of a text field use its font-family (tests/e2e/scenarios/field-font).
// In Geist Mono, where all characters have one width, ten "i" are as wide as ten "W"; in the default font
// they are much narrower. So the width of the text on the screen says which font it is drawn in.
const NARROW = 'iiiiiiiiii';
const WIDE = 'WWWWWWWWWW';

export function App() @{
  const [mono, setMono] = useState(true);
  const font = mono ? 'field mono' : 'field';

  <View class="page">
    <Pressable class="btn" testID="change-font" onPress={() => setMono(!mono)} accessibilityLabel="Change font"><Text>Change font</Text></Pressable>
    <Text>{mono ? 'Font: monospace' : 'Font: default'}</Text>
    <TextInput class={font} testID="value-narrow" accessibilityLabel="Value narrow" value={NARROW} />
    <TextInput class={font} testID="value-wide" accessibilityLabel="Value wide" value={WIDE} />
    <TextInput class={font} testID="placeholder-narrow" accessibilityLabel="Placeholder narrow" placeholder={NARROW} />
    <TextInput class={font} testID="placeholder-wide" accessibilityLabel="Placeholder wide" placeholder={WIDE} />
    <TextInput multiline={true} class={font + ' area'} testID="area-narrow" accessibilityLabel="Area narrow" value={NARROW} />
    <TextInput multiline={true} class={font + ' area'} testID="area-wide" accessibilityLabel="Area wide" value={WIDE} />
  </View>
}
