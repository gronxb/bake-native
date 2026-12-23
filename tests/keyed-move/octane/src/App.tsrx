import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

function Row({ row, onFocus, onBlur, onLast, onOther }) @{
  <View class="row">
    <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
    <TextInput class="field" accessibilityLabel={'Note ' + row} onFocus={onFocus} onBlur={onBlur}
      onChangeText={(text) => {
        if (text.endsWith('z')) onLast(row);
        if (text.endsWith('y')) onOther(row);
      }} />
  </View>
}

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open. Typing "y" gives the row
// another parent. Octane then mounts the row again, as on the web.
export function App() @{
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);
  const [other, setOther] = useState('');
  const focused = () => setFocus((n) => n + 1);
  const blurred = () => setBlur((n) => n + 1);
  const last = (row) => setRows((r) => [...r.filter((other) => other !== row), row]);

  <View class="page">
    <View class="actions">
      <Pressable class="btn" accessibilityLabel="Reverse" onPress={() => setRows((r) => [...r].reverse())}><Text>Reverse</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="Last to top" onPress={() => setRows((r) => [...r.slice(-1), ...r.slice(0, -1)])}><Text>Last to top</Text></Pressable>
    </View>
    <Text testID="state">{'Order ' + rows.join('') + ' focus ' + focus + ' blur ' + blur}</Text>
    @for (const row of rows.filter((row) => row !== other); key row) {
      <Row row={row} onFocus={focused} onBlur={blurred} onLast={last} onOther={setOther} />
    }
    <View>
      @for (const row of rows.filter((row) => row === other); key row) {
        <Row row={row} onFocus={focused} onBlur={blurred} onLast={last} onOther={setOther} />
      }
    </View>
  </View>
}
