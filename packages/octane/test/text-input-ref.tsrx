import { TextInput, View } from '@bake-native/octane';

// The page of `text-input-ref.native.test.ts`.
export function App({ field, multiline, shown }) @{
  <View>
    @if (shown) {
      <TextInput ref={field} multiline={multiline} accessibilityLabel="field" />
    }
    <TextInput accessibilityLabel="another field" />
  </View>
}
