import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// A press changes the page of a field that has the focus. The text shows what the handlers set.
export function App({ log }) @{
  const [mode, setMode] = useState('');
  const [blurs, setBlurs] = useState(0);
  const [changes, setChanges] = useState(0);
  const blurred = () => { log.push('blur ' + mode); setBlurs((n) => n + 1); };
  const changed = () => { log.push('change ' + mode); setChanges((n) => n + 1); };

  <View>
    @for (const to of ['hide', 'remove', 'again']; key to) {
      <Pressable accessibilityLabel={to} onPress={() => setMode(to)}><Text>{to}</Text></Pressable>
    }
    <Text>{'State blur ' + blurs + ' change ' + changes}</Text>
    @if (mode !== 'remove') {
      <View style={{ display: mode === 'hide' ? 'none' : 'flex' }}>
        <TextInput accessibilityLabel="field" onBlur={blurred} onChangeText={changed} />
      </View>
    }
  </View>
}
