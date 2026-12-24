import { ScrollView, Text, TextInput, View } from '@bake-native/octane';
// Probe for #563, never merged: a field low in a plain ScrollView. The row numbers show the scroll in a picture.
// 13 rows of 48 put the field's top at 624, below the top of an iPhone's keyboard and above the end of its screen.
const before = Array.from({ length: 13 }, (_, i) => 'Row ' + (i + 1));
const after = Array.from({ length: 16 }, (_, i) => 'Row ' + (i + 14));

export function App() @{
  <View style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}>
    <ScrollView testID="scroller" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }}>
      @for (const row of before; key row) {
        <View style={{ height: 48, paddingLeft: 16, flexShrink: 0 }}><Text>{row}</Text></View>
      }
      <TextInput class="field" testID="low" accessibilityLabel="Low field" placeholder="Low field" style={{ marginLeft: 16, marginRight: 16, flexShrink: 0 }} />
      @for (const row of after; key row) {
        <View style={{ height: 48, paddingLeft: 16, flexShrink: 0 }}><Text>{row}</Text></View>
      }
    </ScrollView>
  </View>
}
