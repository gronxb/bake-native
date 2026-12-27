import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

const rows = Array.from({ length: 50 }, (_, row) => String(row));

// The app of `removed-page-cases.ts` in core.
export function App() @{
  const [open, setOpen] = useState(false);

  <View>
    <Pressable accessibilityLabel="open" onPress={() => setOpen(true)}><Text>Open</Text></Pressable>
    @if (open) {
      <View>
        <Pressable accessibilityLabel="close" onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
        @for (const row of rows; key row) {
          <View><Text>{'Row ' + row}</Text></View>
        }
      </View>
    }
  </View>
}
