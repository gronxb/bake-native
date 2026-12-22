import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open.
export function App() @{
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);

  <View class="page">
    <View class="actions">
      <Pressable class="btn" accessibilityLabel="Reverse" onPress={() => setRows((r) => [...r].reverse())}><Text>Reverse</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="Last to top" onPress={() => setRows((r) => [...r.slice(-1), ...r.slice(0, -1)])}><Text>Last to top</Text></Pressable>
    </View>
    <Text testID="state">{'Order ' + rows.join('') + ' focus ' + focus + ' blur ' + blur}</Text>
    @for (const row of rows; key row) {
      <View class="row">
        <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
        <TextInput class="field" accessibilityLabel={'Note ' + row}
          onFocus={() => setFocus((n) => n + 1)}
          onBlur={() => setBlur((n) => n + 1)}
          onChangeText={(text) => {
            if (text.endsWith('z')) setRows((r) => [...r.filter((other) => other !== row), row]);
          }} />
      </View>
    }
  </View>
}
