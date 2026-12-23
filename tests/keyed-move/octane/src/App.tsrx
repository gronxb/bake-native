import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

function Row({ row, hidden, onFocus, onBlur, onMove }) @{
  <View class={hidden ? 'row hidden' : 'row'}>
    <Text class="name" testID={'row-' + row}>{'Row ' + row}</Text>
    <TextInput class="field" accessibilityLabel={'Note ' + row} onFocus={() => onFocus(row)} onBlur={onBlur}
      onChangeText={(text) => {
        if (text.endsWith('z')) onMove(row, 'last');
        if (text.endsWith('y')) onMove(row, 'other');
      }} />
  </View>
}

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open. Typing "y" gives the row
// another parent. Octane then mounts the row again, as on the web.
// "Tap: …" makes the next tap on a field start the same move, with no key before it. A hardware key and
// `adb shell input` end Android's touch mode, and with it the state that #638 needs (#550).
export function App() @{
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);
  const [other, setOther] = useState('');
  const [hidden, setHidden] = useState('');
  const [armed, setArmed] = useState('');
  const blurred = () => setBlur((n) => n + 1);
  const move = (row, to) => {
    if (to === 'last') setRows((r) => [...r.filter((other) => other !== row), row]);
    if (to === 'other') setOther(row);
    if (to === 'hide') setHidden(row);
    setArmed('');
  };
  const focused = (row) => {
    setFocus((n) => n + 1);
    move(row, armed);
  };

  <View class="page">
    <View class="actions">
      <Pressable class="btn" accessibilityLabel="Reverse" onPress={() => setRows((r) => [...r].reverse())}><Text>Reverse</Text></Pressable>
      <Pressable class="btn" accessibilityLabel="Last to top" onPress={() => setRows((r) => [...r.slice(-1), ...r.slice(0, -1)])}><Text>Last to top</Text></Pressable>
    </View>
    <View class="actions">
      @for (const to of ['last', 'other', 'hide']; key to) {
        <Pressable class="btn" accessibilityLabel={'Tap: ' + to} onPress={() => setArmed(to)}><Text>{'Tap: ' + to}</Text></Pressable>
      }
    </View>
    <Text testID="state">{'Order ' + rows.join('') + ' focus ' + focus + ' blur ' + blur}</Text>
    @for (const row of rows.filter((row) => row !== other); key row) {
      <Row row={row} hidden={row === hidden} onFocus={focused} onBlur={blurred} onMove={move} />
    }
    <View>
      @for (const row of rows.filter((row) => row === other); key row) {
        <Row row={row} hidden={row === hidden} onFocus={focused} onBlur={blurred} onMove={move} />
      }
    </View>
  </View>
}
