/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Keyed rows keep their views when the order changes. Typing "z" moves the row of the field that
// has the focus to the end, so the move happens while the keyboard is open. Typing "y" gives the row
// another parent. React then mounts the row again, as on the web.
// "Tap: …" makes the next tap on a field start the same move, with no key before it. A hardware key and
// `adb shell input` end Android's touch mode, and with it the state that #638 needs (#550).
// "Tap: hide" hides the row in the focus event, and "Tap: hide, blur" also takes the focus from the field there.
// The state then says whether the row was hidden when the blur came, as the app sees it (#784).
type Move = 'last' | 'other' | 'hide' | 'hide, blur';
export default function App() {
  const [rows, setRows] = useState(['A', 'B', 'C']);
  const [focus, setFocus] = useState(0);
  const [blur, setBlur] = useState(0);
  const [other, setOther] = useState('');
  const [hidden, setHidden] = useState('');
  const [late, setLate] = useState('');
  const [armed, setArmed] = useState<Move | ''>('');
  const move = (row: string, to: Move | '') => {
    if (to === 'last') setRows((r) => [...r.filter((other) => other !== row), row]);
    if (to === 'other') setOther(row);
    if (to.startsWith('hide')) setHidden(row);
    setArmed('');
  };
  const view = (row: string) => (
    <View key={row} className={row === hidden ? 'row hidden' : 'row'}>
      <Text className="name" testID={'row-' + row}>
        {'Row ' + row}
      </Text>
      <TextInput
        className="field"
        accessibilityLabel={'Note ' + row}
        onFocus={(event) => {
          setFocus((n) => n + 1);
          move(row, armed);
          if (armed === 'hide, blur') event.currentTarget.blur();
        }}
        onBlur={() => {
          setBlur((n) => n + 1);
          if (row === hidden) setLate(' after the row was hidden');
        }}
        onChangeText={(text) => {
          if (text.endsWith('z')) move(row, 'last');
          if (text.endsWith('y')) move(row, 'other');
        }}
      />
    </View>
  );
  return (
    <View className="page">
      <View className="actions">
        <Pressable className="btn" accessibilityLabel="Reverse" onPress={() => setRows((r) => [...r].reverse())}>
          <Text>Reverse</Text>
        </Pressable>
        <Pressable
          className="btn"
          accessibilityLabel="Last to top"
          onPress={() => setRows((r) => [...r.slice(-1), ...r.slice(0, -1)])}
        >
          <Text>Last to top</Text>
        </Pressable>
      </View>
      <View className="actions">
        {(['last', 'other', 'hide', 'hide, blur'] as const).map((to) => (
          <Pressable key={to} className="btn" accessibilityLabel={'Tap: ' + to} onPress={() => setArmed(to)}>
            <Text>{'Tap: ' + to}</Text>
          </Pressable>
        ))}
      </View>
      <Text testID="state">{`Order ${rows.join('')} focus ${focus} blur ${blur}${late}`}</Text>
      {rows.filter((row) => row !== other).map(view)}
      <View>{rows.filter((row) => row === other).map(view)}</View>
    </View>
  );
}
